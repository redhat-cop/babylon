"""
babylon-tenant-cluster-pool-manager

- Manage clusters to add capacity to SandboxAPI
"""

import json
import logging

from datetime import datetime, timezone

import kopf

from operatorruntime import OperatorRuntime
from clusterstate import ClusterState
from babylon_async import BabylonApiException, ResourceClaim, TenantClusterPool
from configure_kopf_logging import configure_kopf_logging
from infinite_relative_backoff import InfiniteRelativeBackoff
from sandboxapi import OcpSharedClusterConfiguration
from tenantclusteraction import TenantClusterAction

@kopf.on.startup()
async def on_startup(settings: kopf.OperatorSettings, **_):
    """Configure kopf and initalize runtime on startup."""
    await OperatorRuntime.on_startup()

    # Never give up from network errors
    settings.networking.error_backoffs = InfiniteRelativeBackoff()

    # Store last handled configuration in status
    settings.persistence.diffbase_storage = kopf.StatusDiffBaseStorage(field='status.diffBase')

    # Finalizer
    settings.persistence.finalizer = f"{OperatorRuntime.babylon_domain}/cluster-tenant-pool-manager"

    # Store progress in status.
    settings.persistence.progress_storage = kopf.StatusProgressStorage(field='status.kopf.progress')

    # Only create events for warnings and errors
    settings.posting.level = logging.WARNING

    # Disable scanning for crds and namespaces
    settings.scanning.disabled = True

    configure_kopf_logging()

@kopf.on.cleanup()
async def on_cleanup(**_):
    """Handle cleanup."""
    await OperatorRuntime.on_cleanup()

@kopf.on.create(
    TenantClusterPool.api_group, TenantClusterPool.api_version, TenantClusterPool.plural,
    labels={
        OperatorRuntime.babylon_ignore_label: kopf.ABSENT,
    },
)
async def tenant_cluster_pool_create(logger, body, **_):
    """Handle create of TenantClusterPool"""
    tenant_cluster_pool = TenantClusterPool(OperatorRuntime.babylon, body)
    await manage_tenant_cluster_pool(tenant_cluster_pool, logger)

@kopf.on.delete(
    TenantClusterPool.api_group, TenantClusterPool.api_version, TenantClusterPool.plural,
    labels={
        OperatorRuntime.babylon_ignore_label: kopf.ABSENT,
    },
)
async def tentant_cluster_pool_delete(logger, body, **_):
    """Handle delete of TenantClusterPool"""
    tenant_cluster_pool = TenantClusterPool(OperatorRuntime.babylon, body)
    for cluster in tenant_cluster_pool.clusters:
        if cluster.sandbox_api_state != "removed":
            logger.info(
                "Removing cluster %s on %s deletion",
                cluster.name, tenant_cluster_pool,

            )
            await OperatorRuntime.sandbox_api.remove_ocp_shared_cluster_configuration(
                cluster.name, force=True
            )
        await OperatorRuntime.babylon.delete_resource_claim(
            name=cluster.resource_claim_name,
            namespace=tenant_cluster_pool.namespace,
        )

@kopf.on.resume(
    TenantClusterPool.api_group, TenantClusterPool.api_version, TenantClusterPool.plural,
    labels={
        OperatorRuntime.babylon_ignore_label: kopf.ABSENT,
    },
)
async def tenant_cluster_pool_resume(logger, body, **_):
    """Handle resume of TenantClusterPool"""
    tenant_cluster_pool = TenantClusterPool(OperatorRuntime.babylon, body)
    await manage_tenant_cluster_pool(tenant_cluster_pool, logger)

@kopf.on.update(
    TenantClusterPool.api_group, TenantClusterPool.api_version, TenantClusterPool.plural,
    labels={
        OperatorRuntime.babylon_ignore_label: kopf.ABSENT,
    },
)
async def tenant_cluster_pool_update(logger, body, **_):
    """Handle update of TenantClusterPool"""
    tenant_cluster_pool = TenantClusterPool(OperatorRuntime.babylon, body)
    await manage_tenant_cluster_pool(tenant_cluster_pool, logger)

@kopf.timer(
    TenantClusterPool.api_group, TenantClusterPool.api_version, TenantClusterPool.plural,
    idle=30,
    interval=30,
    initial_delay=30,
    labels={
        OperatorRuntime.babylon_ignore_label: kopf.ABSENT,
    },
)
async def tenant_cluster_pool_timer(logger, body, **_):
    """Periocally manage TenantClusterPool"""
    tenant_cluster_pool = TenantClusterPool(OperatorRuntime.babylon, body)
    await manage_tenant_cluster_pool(tenant_cluster_pool, logger)

@kopf.on.event(
    ResourceClaim.api_group, ResourceClaim.api_version, ResourceClaim.plural,
    label_selector=f"{OperatorRuntime.tenant_cluster_pool_label},!{OperatorRuntime.poolboy_ignore_label}",
)
async def resource_claim_event(body, labels, logger, namespace, **_):
    """Handle ResourceClaim labeled for ClusterTenantPool"""
    resource_claim = ResourceClaim(OperatorRuntime.babylon, body)
    tenant_cluster_pool_name = labels.get(OperatorRuntime.tenant_cluster_pool_label)
    try:
        tenant_cluster_pool = await OperatorRuntime.babylon.get_tenant_cluster_pool(
            name=tenant_cluster_pool_name,
            namespace=namespace,
        )
    except BabylonApiException as err:
        if err.status == 404:
            if not resource_claim.is_deleting:
                logger.warning(
                    "%s labeled for TenantClusterPool %s, but no such pool found.",
                    resource_claim, tenant_cluster_pool_name
                )
            return
        raise

    # Delete handler of TenantClusterPool will handle cleanup of ResourceClaim
    if tenant_cluster_pool.is_deleting:
        return

    for cluster in tenant_cluster_pool.clusters:
        if cluster.resource_claim_name == resource_claim.name:
            await manage_tenant_cluster_pool_cluster_with_resource_claim(
                tenant_cluster_pool, cluster, resource_claim, logger,
            )
            break
    else:
        # Warn if not found and not recently created
        if (datetime.now(timezone.utc) - resource_claim.creation_datetime).total_seconds() > 5:
            logger.warning(
                "%s has label indicating it belongs to %s, but does not appear in status.",
                resource_claim,
                tenant_cluster_pool,
            )

async def clear_tenant_cluster_action(resource_claim: ResourceClaim) -> None:
    """Clear tenant cluster action annotation"""
    await resource_claim.patch({
        "metadata": {
            "annotations": {
                OperatorRuntime.tenant_cluster_action_annotation: None,
            }
        }
    })

async def ensure_tenant_cluster_pool_metadata_is_set(
    tenant_cluster_pool:TenantClusterPool,
    resource_claim:ResourceClaim,
    role:str,
    logger,
) -> None:
    """Set labels an annotations on ResourceClaim for TenantClusterPool

    Role should be either "cluster" or "tenant"
    """
    if resource_claim.labels.get(OperatorRuntime.tenant_cluster_pool_label) != tenant_cluster_pool.name:
        logger.warning(
            "Setting label %s on %s to %s",
            OperatorRuntime.tenant_cluster_pool_label,
            resource_claim,
            tenant_cluster_pool.name,
        )
        await resource_claim.set_labels({
            OperatorRuntime.tenant_cluster_pool_label: tenant_cluster_pool.name,
        })
    annotation_str = json.dumps({
        "name": tenant_cluster_pool.name,
        "role": role,
    }, separators=(',', ':'))
    if resource_claim.annotations.get(OperatorRuntime.tenant_cluster_pool_annotation) != annotation_str:
        logger.warning(
            "Setting annotation %s on %s to %s",
            OperatorRuntime.tenant_cluster_pool_annotation,
            resource_claim,
            annotation_str,
        )
        await resource_claim.set_annotations({
            OperatorRuntime.tenant_cluster_pool_annotation: annotation_str,
        })

async def handle_tenant_cluster_deleted(
    tenant_cluster_pool: TenantClusterPool,
    cluster,
    logger,
) -> None:
    """Handle ResourceClaim for tenant cluster deleted."""
    if cluster.sandbox_api_state != "removed":
        logger.warning(
            "ResourceClaim %s for %s is deleting but has not been removed for the sandbox api",
            cluster.resource_claim_name,
            tenant_cluster_pool,
        )
        await OperatorRuntime.sandbox_api.remove_ocp_shared_cluster_configuration(
            cluster.name, force=True
        )
    else:
        logger.info(
            "ResourceClaim %s for %s deleted",
            cluster.resource_claim_name,
            tenant_cluster_pool,
        )
    await tenant_cluster_pool.remove_cluster_from_status(cluster.resource_claim_name)

async def handle_tenant_cluster_offboard(
    tenant_cluster_pool: TenantClusterPool,
    cluster,
    resource_claim: ResourceClaim,
    logger,
) -> None:
    """Handle offboarding cluster from sandbox api."""
    await OperatorRuntime.sandbox_api.remove_ocp_shared_cluster_configuration(
        cluster.name, force=True
    )
    await tenant_cluster_pool.set_cluster_sandbox_api_state(
        resource_claim_name=cluster.resource_claim_name,
        sandbox_api_state="removed",
    )
    logger.info(
        "Cluster %s for %s removed from sandbox API",
        cluster.name,
        tenant_cluster_pool,
    )
    await clear_tenant_cluster_action(resource_claim)

#pylint: disable=R0913
#pylint: disable=R0917
async def handle_tenant_cluster_with_sandbox_config(
    tenant_cluster_action: TenantClusterAction,
    tenant_cluster_pool: TenantClusterPool,
    cluster,
    resource_claim: ResourceClaim,
    sandbox_config: OcpSharedClusterConfiguration,
    logger,
) -> (int, int):
    """Handle a tentant cluster that is registered in the sandbox API

    Return number of available placements and cluster state."""

    if tenant_cluster_action.action == 'offboard':
        await handle_tenant_cluster_offboard(
            tenant_cluster_pool, cluster, resource_claim, logger,
        )
        return ClusterState.STARTED, 0

    if tenant_cluster_action.action == 'disable':
        if sandbox_config.valid:
            await OperatorRuntime.sandbox_api.disable_ocp_shared_cluster_configuration(
                cluster.name,
            )
            logger.info(
                "Disabling %s cluster %s",
                tenant_cluster_pool, cluster.name
            )
        else:
            logger.debug(
                "Cluster %s for %s is already disabled",
                cluster.name, tenant_cluster_pool
            )
        await clear_tenant_cluster_action(resource_claim)
        await tenant_cluster_pool.set_cluster_sandbox_api_state(
            resource_claim_name=cluster.resource_claim_name,
            sandbox_api_state="disabled",
        )
        return ClusterState.STARTED, 0

    if tenant_cluster_action.action == 'enable':
        if not sandbox_config.valid:
            logger.info(
                "Enabling %s cluster %s",
                tenant_cluster_pool, cluster.name
            )
            await OperatorRuntime.sandbox_api.enable_ocp_shared_cluster_configuration(
                cluster.name,
            )
        else:
            logger.debug(
                "Cluster %s for %s is already enabled",
                cluster.name, tenant_cluster_pool
            )
        await tenant_cluster_pool.set_cluster_sandbox_api_state(
            resource_claim_name=cluster.resource_claim_name,
            sandbox_api_state="available",
        )
        await clear_tenant_cluster_action(resource_claim)
    elif not sandbox_config.valid:
        if cluster.sandbox_api_state != 'disabled':
            logger.info(
                "Cluster %s for %s found disabled",
                cluster.name, tenant_cluster_pool,
            )
            await tenant_cluster_pool.set_cluster_sandbox_api_state(
                resource_claim_name=cluster.resource_claim_name,
                sandbox_api_state="disabled",
            )
        return ClusterState.STARTED, 0

    if cluster.sandbox_api_state != 'available':
        logger.info(
            "Cluster %s for %s found enabled",
            cluster.name, tenant_cluster_pool,
        )
        await tenant_cluster_pool.set_cluster_sandbox_api_state(
            resource_claim_name=cluster.resource_claim_name,
            sandbox_api_state="available",
        )

    placements = await OperatorRuntime.sandbox_api.get_ocp_shared_cluster_configuration_placements(cluster.name)
    return ClusterState.STARTED, sandbox_config.max_placements - len(placements)

async def handle_tenant_cluster_without_sandbox_config(
    tenant_cluster_action: TenantClusterAction,
    tenant_cluster_pool: TenantClusterPool,
    cluster,
    resource_claim: ResourceClaim,
    logger,
) -> (int, int):
    """Handle a tentant cluster that is not currently in the sandbox API

    Return number of available placements and cluster state."""

    if (
        cluster.sandbox_api_state == 'removed' and
        tenant_cluster_action.action != 'onboard'
    ):
        # Cluster is listed as removed as expected.
        return ClusterState.STARTED, 0

    if (
        cluster.sandbox_api_state != 'pending' and
        tenant_cluster_action.action != 'onboard'
    ):
        # Cluster has been manually removed from the sandbox api
        logger.warning(
            "Cluster %s for %s found removed from sandbox api",
            cluster.name,
            tenant_cluster_pool,
        )
        await tenant_cluster_pool.set_cluster_sandbox_api_state(
            resource_claim_name=cluster.resource_claim_name,
            sandbox_api_state="removed",
        )
        return ClusterState.STARTED, 0

    provision_data = resource_claim.provision_data
    for required_field in (
        'openshift_api_url',
        'openshift_cluster_admin_token',
        'openshift_cluster_ingress_domain',
    ):
        if required_field not in provision_data:
            raise kopf.TemporaryError(
                f"Cluster {cluster.name} {resource_claim} for {tenant_cluster_pool} "
                f"is missing provision data '{required_field}'",
                delay=60,
            )

    # Cluster is not in the sandbox api, but should be.
    await OperatorRuntime.sandbox_api.create_ocp_shared_cluster_configuration(
        annotations={
            **tenant_cluster_pool.sandbox_host.annotations,
            "babylon_cluster": OperatorRuntime.babylon_cluster,
            "guid": resource_claim.guid,
            "uuid": resource_claim.uuid,
            "resource_claim_name": resource_claim.name,
            "resource_claim_namespace": resource_claim.namespace,
        },
        api_url=resource_claim.provision_data['openshift_api_url'],
        ingress_domain=resource_claim.provision_data['openshift_cluster_ingress_domain'],
        deployer_admin_sa_token_refresh_interval=tenant_cluster_pool.sandbox_host.deployer_admin_sa_token_refresh_interval,
        deployer_admin_sa_token_target_var=tenant_cluster_pool.sandbox_host.deployer_admin_sa_token_target_var,
        deployer_admin_sa_token_ttl=tenant_cluster_pool.sandbox_host.deployer_admin_sa_token_ttl,
        max_placements=tenant_cluster_pool.sandbox_host.max_placements,
        max_cpu_usage_percentage=tenant_cluster_pool.sandbox_host.max_cpu_usage_percentage,
        max_memory_usage_percentage=tenant_cluster_pool.sandbox_host.max_memory_usage_percentage,
        name=cluster.name,
        quota_required=tenant_cluster_pool.sandbox_host.quota_required,
        token=resource_claim.provision_data['openshift_cluster_admin_token'],
    )
    logger.info("Onboarded cluster %s for %s to sandbox api", cluster.name, tenant_cluster_pool)
    await tenant_cluster_pool.set_cluster_sandbox_api_state(
        resource_claim_name=cluster.resource_claim_name,
        sandbox_api_state="available",
    )
    if tenant_cluster_action.action == 'onboard':
        await clear_tenant_cluster_action(resource_claim)
    return ClusterState.STARTED, tenant_cluster_pool.sandbox_host.max_placements


async def manage_tenant_cluster_pool_cluster(tenant_cluster_pool, cluster, logger) -> (int, int, ResourceClaim|None):
    """Manage cluster for TenantClusterPool
    Return cluster state and number of available placements"""
    try:
        resource_claim = await OperatorRuntime.babylon.get_resource_claim(
            name=cluster.resource_claim_name,
            namespace=tenant_cluster_pool.namespace,
        )
    except BabylonApiException as err:
        if err.status != 404:
            raise
        await handle_tenant_cluster_deleted(tenant_cluster_pool, cluster, logger)
        return ClusterState.DELETED, 0, None

    state, available_placements = await manage_tenant_cluster_pool_cluster_with_resource_claim(
        tenant_cluster_pool, cluster, resource_claim, logger,
    )
    return state, available_placements, resource_claim

async def manage_tenant_cluster_pool(tenant_cluster_pool, logger) -> None:
    """Manage TenantClusterPool"""

    # First manage current clusters...
    (
        available_placement_count,
        cluster_count,
        pending_cluster_count,
        failed_cluster_count,
        latest_creation_datetime
    ) = await manage_tenant_cluster_pool_clusters(
        tenant_cluster_pool, logger
    )

    # Scale-up conditions check...
    # No scale up unless enabled
    if not tenant_cluster_pool.enabled:
        return
    # No scale up if at max clusters count
    if (
        tenant_cluster_pool.max_clusters is not None and
        cluster_count >= tenant_cluster_pool.max_clusters
    ):
        return

    # Give up provisioning clusters for a workshop if there are multiple failures
    if (
        tenant_cluster_pool.workshop_name is not None and
        failed_cluster_count > 1
    ):
        return

    # Don't create a cluster if one was created within the configured start delay
    if (
        latest_creation_datetime is not None and
        (
            datetime.now(timezone.utc) - latest_creation_datetime
        ).total_seconds() < tenant_cluster_pool.cluster_provisioning.start_delay
    ):
        return

    # Don't create a cluster if at or above concurrency limit
    if pending_cluster_count >= tenant_cluster_pool.cluster_provisioning.concurrency:
        return

    if (
        # If below minimum cluster count then provision a cluster
        cluster_count < tenant_cluster_pool.min_clusters
        or
        # Provision a cluster to reach available placement count
        available_placement_count < tenant_cluster_pool.min_available_sandbox_placements
    ):
        await provision_cluster_for_tenant_cluster_pool(tenant_cluster_pool, logger)

async def manage_tenant_cluster_pool_cluster_with_resource_claim(
    tenant_cluster_pool:TenantClusterPool,
    cluster,
    resource_claim:ResourceClaim,
    logger,
) -> (int, int):
    """Manage cluster for TenantClusterPool with associated ResourceClaim.
    Return whether to count the cluster as still existing and number of available placements.

    This method is called from both the ResourceClaim event watcher as well
    as TenantClusterPool management."""

    if resource_claim.is_deleting:
        await handle_tenant_cluster_deleted(tenant_cluster_pool, cluster, logger)
        return ClusterState.DELETED, 0

    await ensure_tenant_cluster_pool_metadata_is_set(
        tenant_cluster_pool,
        resource_claim,
        "cluster",
        logger,
    )

    # Record ResourceClaim state in TenantClusterPool cluster status
    await tenant_cluster_pool.set_cluster_resource_claim_state(
        resource_claim.name, resource_claim.state
    )

    if resource_claim.state in ('provision-failed', 'provision-error'):
        # Delete if older than 10 minutes and not associated to a workshop
        if (
            resource_claim.workshop_provision_name is None and
            (datetime.now(timezone.utc) - resource_claim.creation_datetime).total_seconds() > 600
       ):
            logger.info(
                "Deleting %s %s for %s",
                resource_claim.state,
                resource_claim,
                tenant_cluster_pool,
            )
            await resource_claim.delete()
            await tenant_cluster_pool.remove_cluster_from_status(cluster.resource_claim_name)
            return ClusterState.DELETED, 0

        # Detached indicates failure detected previously after failure and
        # ResourceClaim was kept for tracking failure
        if resource_claim.is_detached:
            return ClusterState.DETACHED, 0
        # Log the failure state
        logger.warning(
            "Cluster %s for %s is %s!",
            cluster.resource_claim_name,
            tenant_cluster_pool,
            resource_claim.state,
        )
        # Force auto-detatch of failed cluster to trigger backend destroy
        await resource_claim.force_autodetatch()
        # Return failed and no placements available
        return ClusterState.FAILED, 0

    # Disable automatic stop and destroy unless owned by a WorkshopProvision
    if resource_claim.workshop_provision_name is None:
        await resource_claim.disable_autostop()
        await resource_claim.disable_autodestroy()

    # If not started then cluster is pending
    if resource_claim.state != 'started':
        return ClusterState.PENDING, 0

    # If any resource is missing state or is not ready then cluster is still pending
    for resource in resource_claim.status.resources:
        if resource.state is None or not resource.ready:
            return ClusterState.PENDING, 0

    sandbox_config = await OperatorRuntime.sandbox_api.get_ocp_shared_cluster_configuration(cluster.name)

    tenant_cluster_action = TenantClusterAction(
        resource_claim.annotations.get(OperatorRuntime.tenant_cluster_action_annotation)
    )

    if sandbox_config is None:
        return await handle_tenant_cluster_without_sandbox_config(
            tenant_cluster_action, tenant_cluster_pool, cluster, resource_claim, logger,
        )

    return await handle_tenant_cluster_with_sandbox_config(
        tenant_cluster_action, tenant_cluster_pool, cluster, resource_claim, sandbox_config, logger,
    )


async def manage_tenant_cluster_pool_clusters(tenant_cluster_pool, logger) -> (int, int, int, int, datetime):
    """Manage clusers associated with TenantClusterPool

    Return:
        - int: available placement count
        - int: cluster count
        - int: pending cluster count
        - int: failed cluster count
        - datetime: when most recent cluster was created
    """
    total_available_placement_count = 0
    cluster_count = 0
    pending_cluster_count = 0
    failed_cluster_count = 0
    latest_creation_datetime = None
    for cluster in tenant_cluster_pool.clusters:
        cluster_state, available_placement_count, resource_claim = await manage_tenant_cluster_pool_cluster(
            tenant_cluster_pool, cluster, logger
        )
        if resource_claim is not None:
            if latest_creation_datetime is None or latest_creation_datetime < resource_claim.creation_datetime:
                latest_creation_datetime = resource_claim.creation_datetime
        # Cluster is started and should contribute placement capacity
        if cluster_state == ClusterState.STARTED:
            cluster_count += 1
        # Cluster is pending successful provision completion
        if cluster_state == ClusterState.PENDING:
            cluster_count += 1
            pending_cluster_count += 1
        # Cluster just failed or failed and detached and does not count towards total
        if cluster_state in (ClusterState.FAILED, ClusterState.DETACHED):
            failed_cluster_count += 1
        total_available_placement_count += available_placement_count

    return (
        total_available_placement_count,
        cluster_count,
        pending_cluster_count,
        failed_cluster_count,
        latest_creation_datetime
    )

async def provision_cluster_for_tenant_cluster_pool(tenant_cluster_pool, logger):
    """Provision a new cluster for TenantClusterPool"""
    logger.info("Provisioning cluster for %s", tenant_cluster_pool)

    # Basic ResourceClaim labels indicate TenantClusterPool name
    resource_claim_labels = {
        OperatorRuntime.tenant_cluster_pool_label: tenant_cluster_pool.name,
    }

    # Pass along any workshop labels to ResourceClaim if set on TenantClusterPool
    for label in (
        OperatorRuntime.workshop_label,
        OperatorRuntime.workshop_provision_label,
        OperatorRuntime.workshop_uid_label,
        OperatorRuntime.workshop_id_label,
    ):
        if label in tenant_cluster_pool.labels:
            resource_claim_labels[label] = tenant_cluster_pool.labels[label]

    resource_claim = await OperatorRuntime.babylon.create_resource_claim(
        annotations={
            OperatorRuntime.tenant_cluster_pool_annotation: json.dumps({
                "name": tenant_cluster_pool.name,
                "role": "cluster",
            }, separators=(',', ':'))
        },
        labels=resource_claim_labels,
        name=f"{tenant_cluster_pool.name}-*",
        namespace=tenant_cluster_pool.namespace,
        owner=tenant_cluster_pool,
        provider_name=tenant_cluster_pool.cluster_provisioning.provider.name,
        parameter_values=tenant_cluster_pool.cluster_provisioning.provider.parameter_values,
    )
    await tenant_cluster_pool.add_cluster_to_status(resource_claim.name)
    logger.info("Created %s for %s", resource_claim, tenant_cluster_pool)
