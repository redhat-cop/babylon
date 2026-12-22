#!/usr/bin/env python3

import asyncio
import json
import logging
import random
import re
import string

from datetime import datetime, timezone, timedelta

from kubernetes_asyncio.client.exceptions import ApiException as k8sApiException

from operatorruntime import OperatorRuntime
from cachedkopfobject import CachedKopfObject
from multiuser import num_users_schema, provision_count


class MultiWorkshop(CachedKopfObject):
    api_group = OperatorRuntime.babylon_domain
    api_version = OperatorRuntime.babylon_api_version
    kind = 'MultiWorkshop'
    plural = 'multiworkshops'

    cache = {}

    @classmethod
    async def preload(cls):
        """Override preload to avoid issues during startup.

        MultiWorkshop preloading can be skipped as resources will be loaded
        on-demand when needed by the operator handlers.
        """
        pass

    def __init__(self, **kwargs):
        """Initialize MultiWorkshop with kopf event parameters."""
        meta = kwargs.get('meta', {})

        init_kwargs = {
            'annotations': kwargs.get('annotations', meta.get('annotations', {})),
            'labels': kwargs.get('labels', meta.get('labels', {})),
            'meta': meta,
            'name': kwargs.get('name', meta.get('name', '')),
            'namespace': kwargs.get('namespace', meta.get('namespace', '')),
            'spec': kwargs.get('spec', {}),
            'status': kwargs.get('status', {}),
            'uid': kwargs.get('uid', meta.get('uid', '')),
        }

        super().__init__(**init_kwargs)

    @property
    def assets(self):
        return self.spec.get('assets', [])

    @property
    def catalog_assets(self):
        """Get only catalog (non-external) assets."""
        return [
            a for a in self.assets
            if a.get('type', 'Workshop') != 'external'
            and a.get('key', '').strip()
            and a.get('name', '').strip()
            and a.get('namespace', '').strip()
        ]

    @property
    def display_name(self):
        return self.spec.get('displayName', self.spec.get('name', self.name))

    @property
    def start_date(self):
        return self.spec.get('startDate')

    @property
    def end_date(self):
        return self.spec.get('endDate')

    @property
    def number_seats(self):
        return self.spec.get('numberSeats', 1)

    @property
    def purpose(self):
        return self.spec.get('purpose')

    @property
    def purpose_activity(self):
        return self.spec.get('purpose-activity')

    @property
    def salesforce_items(self):
        return self.spec.get('salesforceItems', [])

    @property
    def ready_by_date(self):
        return self.spec.get('readyByDate')

    @property
    def multi_workshop_id(self):
        return self.labels.get(OperatorRuntime.multi_workshop_id_label)

    @property
    def portal_url(self):
        return self.status.get('portalURL')

    @property
    def _effective_base_url(self):
        if OperatorRuntime.workshop_base_url:
            return OperatorRuntime.workshop_base_url
        return ''

    @property
    def created_by(self):
        return self.annotations.get(f'{OperatorRuntime.babylon_domain}/created-by', '')

    @property
    def ordered_by(self):
        return self.annotations.get(OperatorRuntime.ordered_by_annotation, self.created_by)

    @property
    def requester(self):
        return self.annotations.get(OperatorRuntime.requester_annotation, self.created_by)

    @staticmethod
    def generate_k8s_name(base_name, max_length=63):
        """Generate a K8s-compliant name with a random 5-char suffix."""
        sanitized = re.sub(r'[^a-z0-9.]', '-', base_name.lower())
        sanitized = re.sub(r'-+', '-', sanitized)
        sanitized = re.sub(r'[-.]*\.[-.]*', '.', sanitized)
        sanitized = sanitized.strip('-.')
        suffix = ''.join(random.choices(string.ascii_lowercase + string.digits, k=5))
        max_base = max_length - 6
        truncated = sanitized[:max_base].rstrip('-.')
        return f"{truncated}-{suffix}"

    async def create_workshops_for_assets(self, logger):
        """Create Workshop/WorkshopProvision or SelfPacedLab/SelfPacedLabProvisionItem CRs for each catalog asset.

        Idempotent: skips assets that already have a Workshop or SelfPacedLab (checked via label selector).
        """
        catalog_assets = self.catalog_assets
        if not catalog_assets:
            logger.info(f"No catalog assets to process for {self}")
            return

        # List workshops already created for this MultiWorkshop
        existing_workshops = {}
        try:
            workshop_list = await OperatorRuntime.custom_objects_api.list_namespaced_custom_object(
                group=OperatorRuntime.babylon_domain,
                version=OperatorRuntime.babylon_api_version,
                namespace=self.namespace,
                plural='workshops',
                label_selector=f"{OperatorRuntime.babylon_domain}/multiworkshop={self.name}",
            )
            for item in workshop_list.get('items', []):
                asset_key = item.get('metadata', {}).get('labels', {}).get(
                    f'{OperatorRuntime.babylon_domain}/asset-key'
                )
                if asset_key:
                    existing_workshops[asset_key] = item['metadata']['name']
        except Exception as e:
            logger.warning(f"Failed to list existing workshops for {self}: {e}")

        # List self-paced labs already created for this MultiWorkshop
        existing_selfpacedlabs = {}
        try:
            spl_list = await OperatorRuntime.custom_objects_api.list_namespaced_custom_object(
                group=OperatorRuntime.babylon_domain,
                version=OperatorRuntime.babylon_api_version,
                namespace=self.namespace,
                plural='selfpacedlabs',
                label_selector=f"{OperatorRuntime.babylon_domain}/multiworkshop={self.name}",
            )
            for item in spl_list.get('items', []):
                asset_key = item.get('metadata', {}).get('labels', {}).get(
                    f'{OperatorRuntime.babylon_domain}/asset-key'
                )
                if asset_key:
                    existing_selfpacedlabs[asset_key] = item['metadata']['name']
        except Exception as e:
            logger.warning(f"Failed to list existing self-paced labs for {self}: {e}")

        updated_assets = []

        for asset in self.assets:
            asset_key = asset.get('key', '')
            asset_type = asset.get('type', 'Workshop')

            if asset_type == 'external' or not asset_key.strip():
                updated_assets.append(asset)
                continue

            if asset_type == 'SelfPacedLab':
                # Already created — skip
                if asset_key in existing_selfpacedlabs:
                    asset_copy = dict(asset)
                    asset_copy['name'] = existing_selfpacedlabs[asset_key]
                    updated_assets.append(asset_copy)
                    continue

                try:
                    spl_name = await self._create_selfpacedlab_and_provision(asset, logger)
                    asset_copy = dict(asset)
                    asset_copy['name'] = spl_name
                    asset_copy['namespace'] = self.namespace
                    updated_assets.append(asset_copy)
                except Exception as e:
                    logger.error(f"Failed to create self-paced lab for asset {asset_key} in {self}: {e}")
                    updated_assets.append(asset)
                continue

            # Already created — skip
            if asset_key in existing_workshops:
                asset_copy = dict(asset)
                asset_copy['name'] = existing_workshops[asset_key]
                updated_assets.append(asset_copy)
                continue

            # Pre-existing workshop (e.g. shared or manually added) — verify it
            # actually exists before skipping creation, since new catalog-item
            # assets also carry a "name" field (set to the catalog-item name).
            asset_name = asset.get('name', '').strip()
            if asset_name:
                try:
                    asset_ns = asset.get('namespace', self.namespace)
                    await OperatorRuntime.custom_objects_api.get_namespaced_custom_object(
                        group=OperatorRuntime.babylon_domain,
                        version=OperatorRuntime.babylon_api_version,
                        namespace=asset_ns,
                        plural='workshops',
                        name=asset_name,
                    )
                    updated_assets.append(asset)
                    continue
                except k8sApiException as e:
                    if e.status != 404:
                        logger.warning(f"Failed to check workshop {asset_name} for {self}: {e}")
                    # Workshop doesn't exist — fall through to creation

            try:
                workshop_name = await self._create_workshop_and_provision(asset, logger)
                asset_copy = dict(asset)
                asset_copy['name'] = workshop_name
                asset_copy['namespace'] = self.namespace
                updated_assets.append(asset_copy)
            except Exception as e:
                logger.error(f"Failed to create workshop for asset {asset_key} in {self}: {e}")
                updated_assets.append(asset)

        try:
            await self.merge_patch({'spec': {'assets': updated_assets}})
        except Exception as e:
            logger.error(f"Failed to update assets for {self}: {e}")

    async def _create_workshop_and_provision(self, asset, logger):
        """Create a Workshop and its WorkshopProvision for a single asset.

        Returns the workshop name.
        """
        asset_key = asset['key']
        asset_namespace = asset['namespace']
        asset_display_name = asset.get('displayName', '')
        asset_description = asset.get('description', '')

        catalog_item_def = await OperatorRuntime.custom_objects_api.get_namespaced_custom_object(
            group=OperatorRuntime.babylon_domain,
            version=OperatorRuntime.babylon_api_version,
            namespace=asset_namespace,
            plural='catalogitems',
            name=asset_key,
        )
        ci_meta = catalog_item_def.get('metadata', {})
        ci_labels = ci_meta.get('labels', {})
        ci_spec = catalog_item_def.get('spec', {})

        base_workshop_name = f"{self.name}-{ci_meta['name']}"
        workshop_name = self.generate_k8s_name(base_workshop_name)

        # --- Workshop labels ---
        workshop_labels = {
            OperatorRuntime.catalog_item_name_label: ci_meta['name'],
            OperatorRuntime.catalog_item_namespace_label: ci_meta['namespace'],
            f'{OperatorRuntime.demo_domain}/white-glove': 'false',
            f'{OperatorRuntime.demo_domain}/lock-enabled': 'true',
            f'{OperatorRuntime.babylon_domain}/multiworkshop': self.name,
            f'{OperatorRuntime.babylon_domain}/asset-key': asset_key,
        }
        asset_uuid = ci_labels.get(OperatorRuntime.asset_uuid_label)
        if asset_uuid:
            workshop_labels[OperatorRuntime.asset_uuid_label] = asset_uuid

        # --- Workshop annotations ---
        is_scheduled = False
        if self.start_date:
            try:
                start_dt = datetime.strptime(self.start_date, '%Y-%m-%dT%H:%M:%SZ').replace(tzinfo=timezone.utc)
                is_scheduled = start_dt > datetime.now(timezone.utc) + timedelta(minutes=15)
            except (ValueError, TypeError):
                pass

        workshop_annotations = {
            f'{OperatorRuntime.babylon_domain}/category': ci_spec.get('category', ''),
            f'{OperatorRuntime.demo_domain}/scheduled': 'true' if is_scheduled else 'false',
            f'{OperatorRuntime.babylon_domain}/created-by': self.created_by,
            f'{OperatorRuntime.babylon_domain}/multiworkshop-source': self.name,
            f'{OperatorRuntime.babylon_domain}/multiworkshop-uid': self.uid,
        }
        if self.requester:
            workshop_annotations[OperatorRuntime.requester_annotation] = self.requester
        if self.ordered_by:
            workshop_annotations[OperatorRuntime.ordered_by_annotation] = self.ordered_by
        if self.purpose:
            workshop_annotations[OperatorRuntime.purpose_annotation] = self.purpose
        if self.purpose_activity:
            workshop_annotations[OperatorRuntime.purpose_activity_annotation] = self.purpose_activity
        if self.salesforce_items:
            workshop_annotations[OperatorRuntime.salesforce_items_annotation] = json.dumps(self.salesforce_items)
        workshop_annotations[f'{OperatorRuntime.demo_domain}/provide_salesforce-id_later'] = (
            str(not bool(self.salesforce_items)).lower()
        )

        message_templates = ci_spec.get('messageTemplates', {})
        if message_templates.get('info'):
            workshop_annotations[f'{OperatorRuntime.demo_domain}/info-message-template'] = json.dumps(message_templates['info'])
        workshop_user_mode = ci_spec.get('workshopUserMode', 'none')
        if workshop_user_mode != 'none' and message_templates.get('user'):
            workshop_annotations[f'{OperatorRuntime.demo_domain}/user-message-template'] = json.dumps(message_templates['user'])

        # --- Workshop spec ---
        workshop_spec = {
            'multiuserServices': workshop_user_mode != 'none',
            'openRegistration': True,
            'lifespan': {},
            'actionSchedule': {},
        }
        if self.start_date:
            workshop_spec['lifespan']['start'] = self.start_date
            workshop_spec['actionSchedule']['start'] = self.start_date
        if self.end_date:
            workshop_spec['lifespan']['end'] = self.end_date
            workshop_spec['actionSchedule']['stop'] = self.end_date
        if self.ready_by_date:
            workshop_spec['lifespan']['readyBy'] = self.ready_by_date

        lifespan_spec = ci_spec.get('lifespan', {})
        if lifespan_spec.get('maximum'):
            workshop_spec['lifespan']['maximum'] = lifespan_spec['maximum']
        if lifespan_spec.get('relativeMaximum'):
            workshop_spec['lifespan']['relativeMaximum'] = lifespan_spec['relativeMaximum']

        if ci_spec.get('workshopLabUiRedirect'):
            workshop_spec['labUserInterface'] = {'redirect': True}

        ws_display = asset_display_name or f"{self.display_name} - {asset_key}"
        if ws_display:
            workshop_spec['displayName'] = ws_display
        if asset_description:
            workshop_spec['description'] = asset_description

        workshop_definition = {
            'apiVersion': f'{OperatorRuntime.babylon_domain}/{OperatorRuntime.babylon_api_version}',
            'kind': 'Workshop',
            'metadata': {
                'name': workshop_name,
                'namespace': self.namespace,
                'labels': workshop_labels,
                'annotations': workshop_annotations,
                'ownerReferences': [self.as_owner_ref()],
            },
            'spec': workshop_spec,
        }

        # Create Workshop (retry on 409 name conflict)
        workshop_def = None
        for attempt in range(3):
            try:
                workshop_def = await OperatorRuntime.custom_objects_api.create_namespaced_custom_object(
                    group=OperatorRuntime.babylon_domain,
                    namespace=self.namespace,
                    plural='workshops',
                    version=OperatorRuntime.babylon_api_version,
                    body=workshop_definition,
                )
                break
            except k8sApiException as e:
                if e.status == 409 and attempt < 2:
                    workshop_name = self.generate_k8s_name(base_workshop_name)
                    workshop_definition['metadata']['name'] = workshop_name
                else:
                    raise

        workshop_uid = workshop_def['metadata']['uid']
        workshop_name = workshop_def['metadata']['name']
        logger.info(f"Created Workshop {workshop_name} for asset {asset_key} in {self}")

        # --- WorkshopProvision ---
        provision_labels = {
            OperatorRuntime.catalog_item_name_label: ci_meta['name'],
            OperatorRuntime.catalog_item_namespace_label: ci_meta['namespace'],
            f'{OperatorRuntime.babylon_domain}/multiworkshop': self.name,
            f'{OperatorRuntime.babylon_domain}/asset-key': asset_key,
        }
        if asset_uuid:
            provision_labels[OperatorRuntime.asset_uuid_label] = asset_uuid

        provision_annotations = {
            f'{OperatorRuntime.babylon_domain}/category': ci_spec.get('category', ''),
            f'{OperatorRuntime.babylon_domain}/multiworkshop-source': self.name,
            f'{OperatorRuntime.babylon_domain}/multiworkshop-uid': self.uid,
            OperatorRuntime.resource_pool_annotation: 'disabled',
        }

        # Collect catalog item parameter defaults (mirrors CatalogItemFormReducer init)
        provision_parameters = {}
        for param in ci_spec.get('parameters', []):
            param_name = param.get('name')
            if not param_name or param_name in ('purpose', 'salesforce_id'):
                continue
            schema = param.get('openAPIV3Schema', {})
            default_value = schema.get('default') if 'default' in schema else param.get('value')
            if default_value is None:
                continue
            provision_parameters[param_name] = default_value

        if self.purpose:
            provision_parameters['purpose'] = self.purpose
        if self.purpose_activity:
            provision_parameters['purpose_activity'] = self.purpose_activity
        if self.salesforce_items:
            provision_parameters['salesforce_items'] = json.dumps(self.salesforce_items)

        if num_users_schema(ci_spec) is not None:
            provision_parameters['num_users'] = self.number_seats
            provision_annotations[f'{OperatorRuntime.babylon_domain}/multiuser-seat-allocation'] = 'true'

        provision_spec = {
            'catalogItem': {
                'name': ci_meta['name'],
                'namespace': ci_meta['namespace'],
            },
            'concurrency': 10,
            'count': provision_count(ci_spec, self.number_seats),
            'parameters': provision_parameters,
            'resourcePool': 'disabled',
            'startDelay': 10,
            'workshopName': workshop_name,
        }
        if self.start_date and self.end_date:
            provision_spec['lifespan'] = {
                'start': self.start_date,
                'end': self.end_date,
            }

        provision_definition = {
            'apiVersion': f'{OperatorRuntime.babylon_domain}/{OperatorRuntime.babylon_api_version}',
            'kind': 'WorkshopProvision',
            'metadata': {
                'name': workshop_name,
                'namespace': self.namespace,
                'labels': provision_labels,
                'annotations': provision_annotations,
                'ownerReferences': [{
                    'apiVersion': f'{OperatorRuntime.babylon_domain}/{OperatorRuntime.babylon_api_version}',
                    'controller': True,
                    'kind': 'Workshop',
                    'name': workshop_name,
                    'uid': workshop_uid,
                }],
            },
            'spec': provision_spec,
        }

        await OperatorRuntime.custom_objects_api.create_namespaced_custom_object(
            group=OperatorRuntime.babylon_domain,
            namespace=self.namespace,
            plural='workshopprovisions',
            version=OperatorRuntime.babylon_api_version,
            body=provision_definition,
        )
        logger.info(f"Created WorkshopProvision {workshop_name} for asset {asset_key} in {self}")

        return workshop_name

    async def _create_selfpacedlab_and_provision(self, asset, logger):
        """Create a SelfPacedLab and its SelfPacedLabProvisionItem for a single asset.

        Returns the self-paced lab name.
        """
        asset_key = asset['key']
        asset_namespace = asset['namespace']
        asset_display_name = asset.get('displayName', '')
        asset_description = asset.get('description', '')

        catalog_item_def = await OperatorRuntime.custom_objects_api.get_namespaced_custom_object(
            group=OperatorRuntime.babylon_domain,
            version=OperatorRuntime.babylon_api_version,
            namespace=asset_namespace,
            plural='catalogitems',
            name=asset_key,
        )
        ci_meta = catalog_item_def.get('metadata', {})
        ci_labels = ci_meta.get('labels', {})
        ci_spec = catalog_item_def.get('spec', {})

        base_spl_name = f"{self.name}-{ci_meta['name']}"
        spl_name = self.generate_k8s_name(base_spl_name)

        # --- SelfPacedLab labels ---
        spl_labels = {
            OperatorRuntime.catalog_item_name_label: ci_meta['name'],
            OperatorRuntime.catalog_item_namespace_label: ci_meta['namespace'],
            f'{OperatorRuntime.demo_domain}/white-glove': 'false',
            f'{OperatorRuntime.demo_domain}/lock-enabled': 'true',
            f'{OperatorRuntime.babylon_domain}/multiworkshop': self.name,
            f'{OperatorRuntime.babylon_domain}/asset-key': asset_key,
        }
        asset_uuid = ci_labels.get(OperatorRuntime.asset_uuid_label)
        if asset_uuid:
            spl_labels[OperatorRuntime.asset_uuid_label] = asset_uuid

        # --- SelfPacedLab annotations ---
        spl_annotations = {
            f'{OperatorRuntime.babylon_domain}/category': ci_spec.get('category', ''),
            f'{OperatorRuntime.babylon_domain}/created-by': self.created_by,
            f'{OperatorRuntime.babylon_domain}/multiworkshop-source': self.name,
            f'{OperatorRuntime.babylon_domain}/multiworkshop-uid': self.uid,
        }
        if self.requester:
            spl_annotations[OperatorRuntime.requester_annotation] = self.requester
        if self.ordered_by:
            spl_annotations[OperatorRuntime.ordered_by_annotation] = self.ordered_by
        if self.purpose:
            spl_annotations[OperatorRuntime.purpose_annotation] = self.purpose
        if self.purpose_activity:
            spl_annotations[OperatorRuntime.purpose_activity_annotation] = self.purpose_activity
        if self.salesforce_items:
            spl_annotations[OperatorRuntime.salesforce_items_annotation] = json.dumps(self.salesforce_items)
        spl_annotations[f'{OperatorRuntime.demo_domain}/provide_salesforce-id_later'] = (
            str(not bool(self.salesforce_items)).lower()
        )

        if ci_spec.get('supportLink'):
            spl_annotations[f'{OperatorRuntime.babylon_domain}/support-link'] = ci_spec['supportLink']

        # --- SelfPacedLab spec ---
        spl_spec = {
            'openRegistration': True,
            'lifespan': {},
        }
        if self.start_date:
            spl_spec['lifespan']['start'] = self.start_date
        if self.end_date:
            spl_spec['lifespan']['end'] = self.end_date

        spl_display = asset_display_name or f"{self.display_name} - {asset_key}"
        if spl_display:
            spl_spec['displayName'] = spl_display
        if asset_description:
            spl_spec['description'] = asset_description

        spl_definition = {
            'apiVersion': f'{OperatorRuntime.babylon_domain}/{OperatorRuntime.babylon_api_version}',
            'kind': 'SelfPacedLab',
            'metadata': {
                'name': spl_name,
                'namespace': self.namespace,
                'labels': spl_labels,
                'annotations': spl_annotations,
                'ownerReferences': [self.as_owner_ref()],
            },
            'spec': spl_spec,
        }

        # Create SelfPacedLab (retry on 409 name conflict)
        spl_def = None
        for attempt in range(3):
            try:
                spl_def = await OperatorRuntime.custom_objects_api.create_namespaced_custom_object(
                    group=OperatorRuntime.babylon_domain,
                    namespace=self.namespace,
                    plural='selfpacedlabs',
                    version=OperatorRuntime.babylon_api_version,
                    body=spl_definition,
                )
                break
            except k8sApiException as e:
                if e.status == 409 and attempt < 2:
                    spl_name = self.generate_k8s_name(base_spl_name)
                    spl_definition['metadata']['name'] = spl_name
                else:
                    raise

        spl_uid = spl_def['metadata']['uid']
        spl_name = spl_def['metadata']['name']
        logger.info(f"Created SelfPacedLab {spl_name} for asset {asset_key} in {self}")

        # --- SelfPacedLabProvisionItem ---
        provision_labels = {
            OperatorRuntime.catalog_item_name_label: ci_meta['name'],
            OperatorRuntime.catalog_item_namespace_label: ci_meta['namespace'],
            f'{OperatorRuntime.babylon_domain}/multiworkshop': self.name,
            f'{OperatorRuntime.babylon_domain}/asset-key': asset_key,
        }
        if asset_uuid:
            provision_labels[OperatorRuntime.asset_uuid_label] = asset_uuid

        provision_annotations = {
            f'{OperatorRuntime.babylon_domain}/category': ci_spec.get('category', ''),
            f'{OperatorRuntime.babylon_domain}/multiworkshop-source': self.name,
            f'{OperatorRuntime.babylon_domain}/multiworkshop-uid': self.uid,
        }

        # Collect catalog item parameter defaults
        provision_parameters = {}
        for param in ci_spec.get('parameters', []):
            param_name = param.get('name')
            if not param_name or param_name in ('purpose', 'salesforce_id'):
                continue
            schema = param.get('openAPIV3Schema', {})
            default_value = schema.get('default') if 'default' in schema else param.get('value')
            if default_value is None:
                continue
            provision_parameters[param_name] = default_value

        if self.purpose:
            provision_parameters['purpose'] = self.purpose
        if self.purpose_activity:
            provision_parameters['purpose_activity'] = self.purpose_activity
        if self.salesforce_items:
            provision_parameters['salesforce_items'] = json.dumps(self.salesforce_items)

        provision_spec = {
            'catalogItem': {
                'name': ci_meta['name'],
                'namespace': ci_meta['namespace'],
            },
            'poolSize': self.number_seats,
            'assignedLifespan': '4h',
            'unassignedLifespan': ci_spec.get('runtime', {}).get('default', '24h'),
            'concurrency': 5,
            'startDelay': 10,
            'selfPacedLabName': spl_name,
            'parameters': provision_parameters,
        }

        provision_definition = {
            'apiVersion': f'{OperatorRuntime.babylon_domain}/{OperatorRuntime.babylon_api_version}',
            'kind': 'SelfPacedLabProvisionItem',
            'metadata': {
                'name': spl_name,
                'namespace': self.namespace,
                'labels': provision_labels,
                'annotations': provision_annotations,
                'ownerReferences': [{
                    'apiVersion': f'{OperatorRuntime.babylon_domain}/{OperatorRuntime.babylon_api_version}',
                    'controller': True,
                    'kind': 'SelfPacedLab',
                    'name': spl_name,
                    'uid': spl_uid,
                }],
            },
            'spec': provision_spec,
        }

        await OperatorRuntime.custom_objects_api.create_namespaced_custom_object(
            group=OperatorRuntime.babylon_domain,
            namespace=self.namespace,
            plural='selfpacedlabprovisionitems',
            version=OperatorRuntime.babylon_api_version,
            body=provision_definition,
        )
        logger.info(f"Created SelfPacedLabProvisionItem {spl_name} for asset {asset_key} in {self}")

        return spl_name

    async def sync_workshops_schedule(self, logger):
        """Sync auto-stop and auto-destroy dates from this MultiWorkshop to child
        Workshops and SelfPacedLabs that have lock-enabled turned on.

        When lock-enabled is true, the child's lifespan (and, for Workshops, the
        action schedule) must stay in sync with the parent MultiWorkshop's
        startDate/endDate. SelfPacedLabs have no action schedule, only a lifespan.

        Iterates over the MultiWorkshop's assets and queries each child
        individually, since they may reside in different namespaces.
        """
        for asset in self.assets:
            asset_type = asset.get('type', 'Workshop')
            asset_name = asset.get('name', '').strip()
            if asset_type == 'external' or not asset_name:
                continue

            is_spl = asset_type == 'SelfPacedLab'
            plural = 'selfpacedlabs' if is_spl else 'workshops'
            kind = 'SelfPacedLab' if is_spl else 'Workshop'
            asset_namespace = asset.get('namespace') or self.namespace

            try:
                item = await OperatorRuntime.custom_objects_api.get_namespaced_custom_object(
                    group=OperatorRuntime.babylon_domain,
                    version=OperatorRuntime.babylon_api_version,
                    namespace=asset_namespace,
                    plural=plural,
                    name=asset_name,
                )
            except k8sApiException as e:
                if e.status == 404:
                    logger.debug(f"{kind} {asset_name} in {asset_namespace} not found, skipping schedule sync")
                else:
                    logger.warning(f"Failed to get {kind} {asset_name} in {asset_namespace} for schedule sync on {self}: {e}")
                continue
            except Exception as e:
                logger.warning(f"Failed to get {kind} {asset_name} in {asset_namespace} for schedule sync on {self}: {e}")
                continue

            item_labels = item.get('metadata', {}).get('labels', {})
            lock_enabled = item_labels.get(f'{OperatorRuntime.demo_domain}/lock-enabled', 'false')
            if lock_enabled != 'true':
                continue

            item_spec = item.get('spec', {})
            item_lifespan = item_spec.get('lifespan', {})
            item_action_schedule = item_spec.get('actionSchedule', {})

            patch_spec = {}

            if self.start_date:
                if item_lifespan.get('start') != self.start_date:
                    patch_spec.setdefault('lifespan', {})['start'] = self.start_date
                if not is_spl and item_action_schedule.get('start') != self.start_date:
                    patch_spec.setdefault('actionSchedule', {})['start'] = self.start_date
            if self.end_date:
                if item_lifespan.get('end') != self.end_date:
                    patch_spec.setdefault('lifespan', {})['end'] = self.end_date
                if not is_spl and item_action_schedule.get('stop') != self.end_date:
                    patch_spec.setdefault('actionSchedule', {})['stop'] = self.end_date

            if not patch_spec:
                continue

            try:
                await OperatorRuntime.custom_objects_api.patch_namespaced_custom_object(
                    group=OperatorRuntime.babylon_domain,
                    version=OperatorRuntime.babylon_api_version,
                    namespace=asset_namespace,
                    plural=plural,
                    name=asset_name,
                    body={'spec': patch_spec},
                    _content_type='application/merge-patch+json',
                )
                logger.info(
                    f"Synced schedule from {self} to locked {kind} {asset_name} in {asset_namespace}: {patch_spec}"
                )
            except Exception as e:
                logger.error(
                    f"Failed to sync schedule to {kind} {asset_name} in {asset_namespace} from {self}: {e}"
                )

    async def update_workshop_ids(self, logger=None):
        """Keep each asset's workshopId in sync with the id label of the resource it names.

        An existing workshopId is not trusted: it can be stale or copied from another
        asset (e.g. after concurrent full-list patches of spec.assets), so it is
        re-read from the resource on every pass and overwritten when it differs.
        """
        if not logger:
            logger = logging.getLogger(__name__)

        assets = self.assets
        if not assets:
            return False

        needs_update = False
        updated_assets = []

        for asset in assets:
            asset_name = asset.get('name')
            asset_type = asset.get('type', 'Workshop')
            if asset_type == 'external' or not asset_name:
                updated_assets.append(asset)
                continue

            plural = 'selfpacedlabs' if asset_type == 'SelfPacedLab' else 'workshops'
            id_label = f'{OperatorRuntime.babylon_domain}/selfpacedlab-id' if asset_type == 'SelfPacedLab' else f'{OperatorRuntime.babylon_domain}/workshop-id'

            try:
                asset_namespace = asset.get('namespace', self.namespace)
                resource = await OperatorRuntime.custom_objects_api.get_namespaced_custom_object(
                    group=OperatorRuntime.babylon_domain,
                    version='v1',
                    namespace=asset_namespace,
                    plural=plural,
                    name=asset_name,
                )

                resource_id = resource.get('metadata', {}).get('labels', {}).get(id_label)
                current_id = asset.get('workshopId')
                if resource_id and resource_id != current_id:
                    asset_copy = asset.copy()
                    asset_copy['workshopId'] = resource_id
                    updated_assets.append(asset_copy)
                    needs_update = True
                    if current_id:
                        logger.warning(
                            f"Corrected {plural} ID for MultiWorkshop {self.name} asset {asset.get('key')}: "
                            f"{current_id} -> {resource_id}"
                        )
                    else:
                        logger.info(f"Found {plural} ID {resource_id} for MultiWorkshop {self.name} asset {asset.get('key')}")
                else:
                    updated_assets.append(asset)

            except Exception as e:
                logger.debug(f"Could not get {plural} {asset_name} for MultiWorkshop {self.name}: {e}")
                updated_assets.append(asset)

        if needs_update:
            try:
                patch = {
                    'spec': {
                        'assets': updated_assets
                    }
                }
                await self.merge_patch(patch)
                logger.info(f"Updated workshop IDs for MultiWorkshop {self.name}")
                return True
            except Exception as e:
                logger.error(f"Failed to update MultiWorkshop {self.name}: {e}")
                return False

        return False

    async def __manage_multi_workshop_id_label(self, logger):
        """Generate a unique multi-workshop-id label to provide a short URL for the portal."""
        if self.multi_workshop_id:
            if not self.portal_url:
                portal_url = f"{self._effective_base_url}/event/{self.multi_workshop_id}"
                await self.merge_patch_status({"portalURL": portal_url})
                logger.info(f"Set portalURL {portal_url} for {self}")
            return

        while True:
            multi_workshop_id = ''.join(random.choice('23456789abcdefghjkmnpqrstuvwxyz') for i in range(6))
            workshop_list = await OperatorRuntime.custom_objects_api.list_cluster_custom_object(
                group=self.api_group,
                version=self.api_version,
                plural=self.plural,
                label_selector=f"{OperatorRuntime.multi_workshop_id_label}={multi_workshop_id}",
            )
            if not workshop_list.get('items'):
                break

        await self.merge_patch({
            "metadata": {
                "labels": {
                    OperatorRuntime.multi_workshop_id_label: multi_workshop_id,
                }
            }
        })
        logger.info(f"Assigned multi-workshop-id {multi_workshop_id} to {self}")

        portal_url = f"{self._effective_base_url}/event/{multi_workshop_id}"
        await self.merge_patch_status({"portalURL": portal_url})
        logger.info(f"Set portalURL {portal_url} for {self}")

    async def handle_create(self, logger):
        """Handle MultiWorkshop creation."""
        logger.info(f"MultiWorkshop {self.name} created")
        await self.__manage_multi_workshop_id_label(logger=logger)
        await self.create_workshops_for_assets(logger)

    async def handle_update(self, logger):
        """Handle MultiWorkshop updates."""
        logger.debug(f"MultiWorkshop {self.name} updated")
        await self.__manage_multi_workshop_id_label(logger=logger)
        await self.sync_workshops_schedule(logger)

    async def handle_delete(self, logger):
        """Handle MultiWorkshop deletion."""
        logger.info(f"MultiWorkshop {self.name} deleted")

    async def handle_resume(self, logger):
        """Handle MultiWorkshop resume."""
        logger.info(f"MultiWorkshop {self.name} resumed")
        await self.__manage_multi_workshop_id_label(logger=logger)

    @property
    def end_datetime(self):
        if not self.end_date:
            return None
        try:
            return datetime.strptime(self.end_date, '%Y-%m-%dT%H:%M:%SZ').replace(tzinfo=timezone.utc)
        except (ValueError, TypeError):
            return None

    async def manage(self, logger):
        """Periodic management tasks for MultiWorkshop."""
        await self.update_workshop_ids(logger)
        await self.sync_workshops_schedule(logger)
