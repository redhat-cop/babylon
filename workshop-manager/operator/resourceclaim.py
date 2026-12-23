import json

from copy import deepcopy
from datetime import datetime, timezone

from kubernetes_asyncio.client.exceptions import ApiException as k8sApiException

from operatorruntime import OperatorRuntime
from k8sobject import K8sObject
from labuserinterface import LabUserInterface
from userassignment import UserAssignment

import workshop as workshop_import
import workshopuserassignment

class ResourceClaim(K8sObject):
    api_group = OperatorRuntime.poolboy_domain
    api_version = OperatorRuntime.poolboy_api_version
    kind = 'ResourceClaim'
    plural = 'resourceclaims'

    lab_ui_url_keys = ('bookbag_url', 'lab_ui_url', 'labUserInterfaceUrl', 'showroom_primary_view_url')

    @classmethod
    async def handle_workshop_event(cls, event, logger):
        definition = event.get('object')
        if not definition or definition.get('kind') != 'ResourceClaim':
            logger.warning(event)
            return

        resource_claim = cls(definition=definition)
        event_type = event.get('type')
        logger.debug(f"Handling {resource_claim} {event.get('type') or 'EVENT'}")

        workshop = None
        try:
            workshop = await resource_claim.get_workshop()
        except k8sApiException as exception:
            if exception.status != 404:
                logger.exception("Failed to get workshop %s", resource_claim.workshop_name)

        if event.get('type') == 'DELETED' or resource_claim.deletion_timestamp is not None:
            if workshop is not None:
                await workshop.remove_resource_claim_from_status(resource_claim, logger=logger)
            await resource_claim.delete_workshop_user_assignments(logger=logger)
            return

        if workshop is None:
            logger.warning(
                f"{resource_claim} references mising Workshop {resource_claim.workshop_name}"
            )
            return

        await workshop.add_resource_claim_to_status(resource_claim, logger=logger)

        if not resource_claim.provision_complete or resource_claim.is_failed:
            return

        async with workshop.lock:
            await resource_claim.manage_workshop_user_assignments(
                logger = logger,
                workshop = workshop,
            )

    @property
    def deletion_timestamp(self):
        return self.metadata.get('deletionTimestamp')
    
    @property
    def effective_lifespan_end(self):
        lifespan_end_timestamp = self.definition.get('status', {}).get('lifespan', {}).get('end')
        if not lifespan_end_timestamp:
            return None
        return datetime.strptime(
            lifespan_end_timestamp, '%Y-%m-%dT%H:%M:%SZ'
        ).replace(tzinfo=timezone.utc)

    @property
    def is_detached(self) -> bool:
        """Indicate if ResourceHandle is detached from ResourceClaim.
        Indicates auto-destroy has been triggered."""
        return self.definition.get('status', {}).get('resourceHandle', {}).get('detached', False)

    @property
    def is_failed(self):
        if 'status' not in self.definition or 'resources' not in self.definition['status']:
            return False
        for resource in self.definition['status']['resources']:
            state = resource.get('state')
            if not state:
                return False
            if state['kind'] == 'AnarchySubject':
                current_state = state.get('spec', {}).get('vars', {}).get('current_state')
                if current_state is not None and (
                    current_state.endswith('-failed') or
                    current_state in ["provision-error", "provision-cancelled"]
                ):
                    return True
        return False

    @property
    def deployer_job_launched(self) -> bool:
        """Return whether a deployer job was launched to provision any resource.

        When the governor fails before it launches the deployer, for example
        because sandbox-api could not book a placement, the AnarchySubject
        ends in provision-error and towerJobs.provision has no deployerJob."""
        for resource in self.definition.get('status', {}).get('resources', []):
            state = resource.get('state')
            if not state or state.get('kind') != 'AnarchySubject':
                continue
            if state.get('status', {}).get('towerJobs', {}).get('provision', {}).get('deployerJob'):
                return True
        return False

    @property
    def provision_failed_datetime(self) -> datetime:
        """Return when provisioning failed, falling back to creation time."""
        latest = None
        for resource in self.definition.get('status', {}).get('resources', []):
            state = resource.get('state')
            if not state or state.get('kind') != 'AnarchySubject':
                continue
            ts = state.get('status', {}).get('towerJobs', {}).get('provision', {}).get('completeTimestamp')
            if not ts:
                continue
            try:
                dt = datetime.strptime(ts, '%Y-%m-%dT%H:%M:%SZ').replace(tzinfo=timezone.utc)
            except ValueError:
                continue
            if latest is None or dt > latest:
                latest = dt
        return latest or self.creation_datetime

    @property
    def is_old_format(self):
        return not 'provider' in self.definition['spec']

    @property
    def is_tenant_cluster(self) -> bool:
        """Return whether ResourceClaim is a managed by a TenantClusterPool"""
        return OperatorRuntime.tenant_cluster_pool_label in self.labels

    @property
    def provision_complete(self):
        if not 'status' in self.definition \
        or not 'resources' in self.definition['status']:
            return False
        for resource in self.definition['status']['resources']:
            state = resource.get('state')
            if not state:
                return False
            if state['kind'] == 'AnarchySubject':
                # Anarchy Governor is not setting the completeTimestamp for failed states yet
                # so we need to check the current_state to determine if the provision is failed which
                # means completed provision
                # TODO: Remove this check once Anarchy Governor sets completeTimestamp for failed states (GPTEINFRA-10007)
                current_state = state.get('spec', {}).get('vars', {}).get('current_state')
                if current_state is not None and (
                    current_state.endswith('-failed') or
                    current_state in ["provision-error", "provision-cancelled"]
                ):
                    return True

                if not state.get('status', {}).get('towerJobs', {}).get('provision', {}).get('completeTimestamp'):
                    return False

        return True

    @property
    def resource_handle_name(self):
        return self.status.get('resourceHandle', {}).get('name')

    @property
    def resource_handle_namespace(self):
        return self.status.get('resourceHandle', {}).get('namespace')

    @property
    def start_datetime(self):
        ts = self.start_timestamp
        if ts:
            return datetime.strptime(ts, '%Y-%m-%dT%H:%M:%S%z')
        return None

    @property
    def start_timestamp(self):
        if self.is_old_format:
            for resource in self.definition['spec']['resources']:
                if 'start' in resource['template']['spec']['vars'].get('action_schedule', {}):
                    return resource['template']['spec']['vars']['action_schedule']['start']
        return self.definition['spec'].get('provider', {}).get('parameterValues', {}).get('start_timestamp')

    @property
    def stop_datetime(self):
        ts = self.stop_timestamp
        if ts:
            return datetime.strptime(ts, '%Y-%m-%dT%H:%M:%S%z')
        return None

    @property
    def stop_timestamp(self):
        if self.is_old_format:
            for resource in self.definition['spec']['resources']:
                if 'stop' in resource['template']['spec']['vars'].get('action_schedule', {}):
                    return resource['template']['spec']['vars']['action_schedule']['stop']
        return self.definition['spec'].get('provider', {}).get('parameterValues', {}).get('stop_timestamp')

    @property
    def workshop_name(self):
        return self.labels.get(OperatorRuntime.workshop_label)

    def as_user_assignment(self):
        annotations = self.definition['metadata'].get('annotations', {})
        lab_user_interface = None
        provision_data = {}
        provision_messages = []

        for resource in self.definition.get('status', {}).get('resources', []):
            name =  resource.get('name')
            state = resource.get('state')
            if not state or not state['kind'] == 'AnarchySubject':
                continue
            state_vars = state['spec']['vars']
            if 'provision_data' in state_vars:
                provision_data[name] = {}
                provision_data[name].update({
                    k: v for k, v in state_vars['provision_data'].items() if k not in self.lab_ui_url_keys
                })
                for lab_ui_url_key in self.lab_ui_url_keys:
                    if lab_ui_url_key in state_vars['provision_data']:
                        lab_user_interface = LabUserInterface(
                            url = state_vars['provision_data'][lab_ui_url_key]
                        )
                        break
            if 'provision_messages' in state_vars:
                provision_messages.extend(state_vars['provision_messages'])

        if OperatorRuntime.lab_ui_url_annotation in annotations:
            lab_user_interface = LabUserInterface(
                url = annotations[OperatorRuntime.lab_ui_url_annotation]
            )

        return UserAssignment(
             data = provision_data,
             lab_user_interface = lab_user_interface,
             messages = "\n".join(provision_messages) if provision_messages else None,
             resource_claim_name = self.name,
        )

    def get_user_assignments(self, logger):
        annotations = self.definition['metadata'].get('annotations', {})

        user_assignments = []

        for resource in self.definition.get('status', {}).get('resources', []):
            state = resource.get('state')
            if not state or not state['kind'] == 'AnarchySubject':
                continue
            for user_name, user_data in state['spec']['vars'].get('provision_data', {}).get('users', {}).items():
                user_assignment = None
                pruned_user_data = {
                    k: v for k, v in user_data.items() if k != 'msg' and k not in self.lab_ui_url_keys
                }
                user_messages = user_data.get('msg')
                for iter_user in user_assignments:
                    if iter_user.user_name == user_name:
                        user_assignment = iter_user
                        user_assignment.data.update(pruned_user_data)
                        if user_messages:
                            if user_assignment.messages:
                                user_assignment.messages = f"{user_assignment.messages}\n{user_messages}"
                            else:
                                user_assignment.messages = user_messages
                        break
                else:
                    user_assignment = UserAssignment(
                        data = pruned_user_data,
                        messages = user_messages,
                        resource_claim_name = self.name,
                        user_name = user_name,
                    )
                    user_assignments.append(user_assignment)
                for lab_ui_url_key in self.lab_ui_url_keys:
                    if lab_ui_url_key in user_data:
                        user_assignment.lab_user_interface = LabUserInterface(
                            url = user_data[lab_ui_url_key]
                        )
                        break

        if OperatorRuntime.lab_ui_urls_annotation in annotations:
            try:
                lab_ui_urls = json.loads(annotations[OperatorRuntime.lab_ui_urls_annotation])
            except json.decoder.JSONDecodeError as exception:
                logger.warning(
                    f"Failed to parse {OperatorRuntime.lab_ui_urls_annotation} annotation "
                    f"for ResourceClaim {self.name} in {self.namespace}: {exception.msg}"
                )
            if isinstance(lab_ui_urls, dict):
                for user_name, url in lab_ui_urls.items():
                    for user_assignment in user_assignments:
                        if user_assignment.resource_claim_name == self.name \
                        and user_assignment.user_name == user_name:
                            if user_assignment.lab_user_interface:
                                user_assignment.lab_user_interface.url = url
                            else:
                                user_assignment.lab_user_interface = LabUserInterface(url=url)
                            break
                    else:
                        user_assignments.append(
                            UserAssignment(
                                lab_user_interface = LabUserInterface(url=url),
                                user_name = user_name,
                                resource_claim_name = self.name,
                            )
                        )
            else:
                logger.warning(
                    f"{OperatorRuntime.lab_ui_urls_annotation} annotation for ResourceClaim "
                    f"{self.name} in {self.namespace} is not a dictionary!"
                )

        return user_assignments

    async def adjust_action_schedule_and_lifetime(
        self,
        lifespan_end=None,
        logger=None,
        start_datetime=None,
        stop_datetime=None,
    ):
        resource_claim_patch = {}
        if lifespan_end and lifespan_end != self.effective_lifespan_end:
            lifespan_end_ts = lifespan_end.strftime('%FT%TZ')
            lifespan_maximum_days = 1 + int((lifespan_end - self.creation_datetime).total_seconds() / 60 / 60 / 24)
            lifespan_relative_maximum_days = 1 + int((lifespan_end - datetime.now(timezone.utc)).total_seconds() / 60 / 60 / 24)
            logger.info(f"Extending lifetime of {self} to {lifespan_end_ts}")

            # Override lifespan in ResourceHandle to allow extension required by ResourceClaim
            if not self.is_detached and self.resource_handle_name and self.resource_handle_namespace:
                try:
                    await OperatorRuntime.custom_objects_api.patch_namespaced_custom_object(
                        group = self.api_group,
                        name = self.resource_handle_name,
                        namespace = self.resource_handle_namespace,
                        plural = "resourcehandles",
                        version = self.api_version,
                        _content_type = 'application/merge-patch+json',
                        body = {
                            "spec": {
                                "lifespan": {
                                    "end": lifespan_end_ts,
                                    "maximum": f"{lifespan_maximum_days}d",
                                    "relativeMaximum": f"{lifespan_relative_maximum_days}d"
                                }
                            }
                        }
                    )
                except k8sApiException as exception:
                    if exception.status == 404:
                        logger.warning("%s ResourceHandle %s not found", self, self.resource_handle_name)
                        return
                    raise

            resource_claim_patch = {
                "spec": {
                    "lifespan": {
                        "end": lifespan_end_ts,
                    }
                }
            }

        # Check if action schedule needs to be adjusted:
        # - Start: only update if both values exist and are different
        # - Stop: update if new value provided AND (no existing value OR values are different)
        start_needs_update = start_datetime and self.start_datetime and start_datetime != self.start_datetime
        stop_needs_update = stop_datetime and (not self.stop_datetime or stop_datetime != self.stop_datetime)

        if start_needs_update or stop_needs_update:
            logger.info(f"Adjusting action schedule of {self}")
            if self.is_old_format:
                resource_claim_patch.setdefault('spec', {}).setdefault('resources', [])
                for resource in self.definition.get('spec', {}).get('resources', []):
                    resource_copy = deepcopy(resource)
                    action_schedule = resource_copy.get('template', {}).get('spec', {}).get('vars', {}).get('action_schedule', {})
                    if start_needs_update and 'start' in action_schedule:
                        action_schedule['start'] = start_datetime.strftime('%FT%TZ')
                    if stop_needs_update:
                        action_schedule['stop'] = stop_datetime.strftime('%FT%TZ')
                    resource_claim_patch['spec']['resources'].append(resource_copy)
            else:
                resource_claim_patch.setdefault('spec', {}).setdefault('provider', {}).setdefault('parameterValues', {})
                if start_needs_update:
                    resource_claim_patch['spec']['provider']['parameterValues']['start_timestamp'] = start_datetime.strftime('%FT%TZ')
                if stop_needs_update:
                    resource_claim_patch['spec']['provider']['parameterValues']['stop_timestamp'] = stop_datetime.strftime('%FT%TZ')

        if resource_claim_patch:
            await self.merge_patch(resource_claim_patch)

    async def delete_workshop_user_assignments(self, logger):
        await workshopuserassignment.WorkshopUserAssignment.delete_for_resource_claim(
            logger = logger,
            namespace = self.namespace,
            resource_claim_name = self.name,
        )

    async def get_workshop(self):
        return await workshop_import.Workshop.get(name=self.workshop_name, namespace=self.namespace)

    async def manage_workshop_user_assignments(self, logger, workshop):
        user_assignments = (
            self.get_user_assignments(logger=logger)
            if workshop.multiuser_services else
            [self.as_user_assignment()]
        )

        for user_assignment in user_assignments:
            workshop_user_assignment = await workshopuserassignment.WorkshopUserAssignment.find(
                namespace = self.namespace,
                resource_claim_name = self.name,
                user_name = user_assignment.user_name,
                workshop_name = workshop.name,
            )
            lab_user_interface = (
                user_assignment.lab_user_interface.serialize()
                if user_assignment.lab_user_interface else None
            )
            if workshop_user_assignment:
                if (
                    workshop_user_assignment.data != user_assignment.data or
                    workshop_user_assignment.spec.get('labUserInterface') != lab_user_interface or
                    workshop_user_assignment.messages != user_assignment.messages
                ):
                    await workshop_user_assignment.merge_patch({
                        "data": user_assignment.data,
                        "labUserInterface": lab_user_interface,
                        "messages": user_assignment.messages,
                    })
            else:
                workshop_user_assignment = await workshopuserassignment.WorkshopUserAssignment.create(
                    data = user_assignment.data,
                    lab_user_interface = user_assignment.lab_user_interface,
                    messages = user_assignment.messages,
                    namespace = self.namespace,
                    resource_claim = self,
                    user_name = user_assignment.user_name,
                    workshop_name = workshop.name,
                    workshop_id=workshop.workshop_id,
                )
                logger.info(f"Created {workshop_user_assignment} for {workshop} {self}")
