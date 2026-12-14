#!/usr/bin/env python3

import asyncio
import copy
import gzip
import json
import logging
import os
import re
import time
from datetime import datetime, timezone
from urllib.parse import parse_qs, quote, urlencode, urlparse

import aiohttp
from aiohttp import web

import kubernetes_asyncio
import redis.asyncio as redis
from hotfix import HotfixKubeApiClient
from randomstring import random_string
from audit import audit_log, audit_log_api_action, parse_k8s_path
from catalog_order_policy import (
    CatalogOrderPolicyError,
    catalog_item_is_visible,
    classify_order_request,
    enforce_catalog_order_policy,
    reject_direct_catalog_item_order_write,
    reject_server_side_apply,
)
from catalog_item_order import ORDER_ACCESS_VERBS
from catalog_item_order_kube import KubeError, KubeOrderClient
from catalog_item_order_service import CatalogItemOrderService, OrderApiError
from catalog_item_order_approvals import ApprovalApiError, ApprovalService
from catalog_item_order_manager import ReportingApiClient

app_api_client = core_v1_api = custom_objects_api = None
console_url = None
redis_connection = None
babylon_namespace = os.environ.get('BABYLON_NAMESPACE')
interface_name = os.environ.get('INTERFACE_NAME');
system_status_configmap_name = os.environ.get('SYSTEM_STATUS_CONFIGMAP', 'babylon-system-status')
groups = []
groups_last_update = 0
admin_api = os.environ.get('ADMIN_API', 'http://babylon-admin.babylon-admin.svc.cluster.local:8080')
reporting_api = os.environ.get('SALESFORCE_API', 'http://reporting-api.demo-reporting.svc.cluster.local:8080')
sandbox_api = os.environ.get('SANDBOX_API', 'http://sandbox-api.babylon-sandbox-api.svc.cluster.local:8080')
sandbox_api_authorization_token = os.environ.get('SANDBOX_AUTHORIZATION_TOKEN')
shared_cluster_manager_token = os.environ.get('SHARED_CLUSTER_MANAGER_TOKEN')
reporting_api_authorization_token = os.environ.get('SALESFORCE_AUTHORIZATION_TOKEN')
# Jira/Confluence are accessed as an Atlassian service account using OAuth 2.0
# client credentials. API calls go through the api.atlassian.com gateway
# (scoped by cloud id); jira_base_url is only used to build browse links.
jira_base_url = os.environ.get('JIRA_BASE_URL', 'https://redhat.atlassian.net')
jira_client_id = os.environ.get('JIRA_CLIENT_ID')
jira_client_secret = os.environ.get('JIRA_CLIENT_SECRET')
jira_cloud_id = os.environ.get('JIRA_CLOUD_ID')
jira_project_key = os.environ.get('JIRA_PROJECT_KEY', 'RHDPSPPT')
# JSM "Customer Request Type" for WGR tickets. Untyped tickets fall back to the
# project's default SLA, so every WGR ticket is created with this request type.
# JIRA_WGR_REQUEST_TYPE_ID skips the lookup; otherwise the id is resolved once
# by name through the Service Management API and cached.
jira_request_type_field = os.environ.get('JIRA_REQUEST_TYPE_FIELD', 'customfield_10010')
jira_wgr_request_type_id = os.environ.get('JIRA_WGR_REQUEST_TYPE_ID')
jira_wgr_request_type_name = os.environ.get('JIRA_WGR_REQUEST_TYPE_NAME', 'White Glove Workshops')
atlassian_api_url = os.environ.get('ATLASSIAN_API_URL', 'https://api.atlassian.com')
atlassian_token_url = os.environ.get('ATLASSIAN_TOKEN_URL', 'https://auth.atlassian.com/oauth/token')
jira_oauth_token = {'access_token': None, 'expires_at': 0}
jira_oauth_token_lock = asyncio.Lock()
response_cache = {}
response_cache_clean_interval = int(os.environ.get('RESPONSE_CACHE_CLEAN_INTERVAL', 60))
response_cache_max_entries = int(os.environ.get('RESPONSE_CACHE_MAX_ENTRIES', 1000))
response_cache_max_bytes = int(os.environ.get('RESPONSE_CACHE_MAX_BYTES', 33554432))
response_cache_max_in_flight = max(
    1, int(os.environ.get('RESPONSE_CACHE_MAX_IN_FLIGHT', 10))
)
response_cache_bytes = 0
response_cache_miss_semaphore = asyncio.Semaphore(response_cache_max_in_flight)
response_cache_clean_task = None
session_cache = {}
session_lifetime = int(os.environ.get('SESSION_LIFETIME', 600))

logging.basicConfig(level=os.environ.get('LOGGING_LEVEL', 'INFO'))

def proxy_api_client(session):
    api_client = HotfixKubeApiClient()
    if os.environ.get('ENVIRONMENT') == 'development':
        return api_client
    set_impersonation_for_session(api_client, session)
    return api_client

def set_impersonation_for_session(api_client, session):
    """Set headers in api_client to impersonate session user ."""
    api_client.default_headers['Impersonate-User'] = session['user']
    api_client.default_headers.discard('Impersonate-Group')
    for group in session['groups']:
        api_client.default_headers.add('Impersonate-Group', group)
    return api_client

async def api_proxy(method, url, headers, data=None, params=None):
    async with aiohttp.ClientSession() as session:
        headers = {
            key: value for (key, value) in headers.items()
            if key.lower() not in ('host', 'content-length')
        }
        if data:
            headers['Content-Length'] = str(len(data))
        resp = await session.request(
            allow_redirects=False,
            data=data,
            headers=headers,
            method=method,
            params=params,
            url=url,
        )
        excluded_headers = [
            'connection',
            'content-encoding',
            'content-length',
            'keep-alive',
            'proxy-authenticate',
            'proxy-authorization',
            'te',
            'trailers',
            'transfer-encoding',
            'upgrade',
        ]
        headers = {
            name: value for (name, value) in resp.headers.items()
            if name.lower() not in excluded_headers
        }
        data = gzip.compress(await resp.read(), compresslevel=5)
        headers['Content-Encoding'] = 'gzip'
        headers['Content-Type'] = 'application/json'
        return web.Response(
            body=data,
            headers=headers,
            status=resp.status,
        )

async def on_startup(app):
    global app_api_client, babylon_namespace, console_url, core_v1_api, custom_objects_api, redis_connection, response_cache_clean_task
    if os.path.exists('/run/secrets/kubernetes.io/serviceaccount'):
        kubernetes_asyncio.config.load_incluster_config()
        if not babylon_namespace:
            with open('/run/secrets/kubernetes.io/serviceaccount/namespace') as f:
                babylon_namespace = f.read()
    else:
        await kubernetes_asyncio.config.load_kube_config()
        if not babylon_namespace:
            raise Exception(
                'Unable to determine babylon namespace. '
                'Please set BABYLON_NAMESPACE environment variable.'
            )
    app_api_client = kubernetes_asyncio.client.ApiClient()
    core_v1_api = kubernetes_asyncio.client.CoreV1Api(app_api_client)
    custom_objects_api = kubernetes_asyncio.client.CustomObjectsApi(app_api_client)
    console_url = (
        await core_v1_api.read_namespaced_config_map('console-public', 'openshift-config-managed')
    ).data['consoleURL']

    if 'REDIS_PASSWORD' in os.environ:
        redis_connection = redis.Redis(
            db = 0,
            decode_responses = True,
            host = os.environ.get('REDIS_SERVER', 'redis'),
            password = os.environ.get('REDIS_PASSWORD'),
            port = int(os.environ.get('REDIS_PORT', 6379)),
            username = os.environ.get('REDIS_USER', 'default'),
        )

    response_cache_clean_task = asyncio.create_task(response_cache_clean())

async def on_cleanup(app):
    response_cache_clean_task.cancel()
    await response_cache_clean_task
    await app_api_client.close()

async def check_admin_access(api_client):
    """
    Check and return true if api_client is configured with babylon admin access.
    Access is determined by whether the user can directly manage AnarchySubjects.
    """
    return await check_api_access(api_client, 'anarchy.gpte.redhat.com', 'anarchysubjects', 'patch')

async def check_api_access(api_client, group, plural, verb, namespace=None, name=None):
    """
    Check and return true if api_client has specified access rights.
    """
    self_subject_access_review = {
        "apiVersion": "authorization.k8s.io/v1",
        "kind": "SelfSubjectAccessReview",
        "spec": {
            "resourceAttributes": {
                "group": group,
                "resource": plural,
                "verb": verb,
            }
        }
    }
    if namespace is not None:
        self_subject_access_review['spec']['resourceAttributes']['namespace'] = namespace
    if name is not None:
        self_subject_access_review['spec']['resourceAttributes']['name'] = name
    (data, status, headers) = await api_client.call_api(
        '/apis/authorization.k8s.io/v1/selfsubjectaccessreviews',
        'POST',
        auth_settings = ['BearerToken'],
        body = self_subject_access_review,
        response_types_map = {
            201: "object",
            401: None,
        }
    )
    return data.get('status', {}).get('allowed', False)

async def check_user_support_access(api_client):
    """
    Check and return true if api_client is configured with babylon admin access.
    Access is determined by whether the user can manage ResourceClaims in any namespace.
    """
    return await check_api_access(api_client, "poolboy.gpte.redhat.com", "resourceclaims", "patch")

async def get_catalog_namespaces(api_client):
    namespaces = []
    namespace_list = await core_v1_api.list_namespace(
        label_selector = f"babylon.gpte.redhat.com/interface={interface_name}" if interface_name else 'babylon.gpte.redhat.com/catalog'
    )
    for ns in namespace_list.items:
        if await check_api_access(
            api_client, "babylon.gpte.redhat.com", "catalogitems", "list", ns.metadata.name
        ):
            namespaces.append({
                'name': ns.metadata.name,
                'displayName': ns.metadata.annotations.get('openshift.io/display-name', ns.metadata.name),
                'description': ns.metadata.annotations.get('openshift.io/description', f"Catalog {ns.metadata.name}")
            })
    return namespaces

async def get_openshift_auth_user():
    user = await custom_objects_api.get_cluster_custom_object(
        'user.openshift.io', 'v1', 'users', '~'
    )
    return(user['metadata']['name'])

async def get_user_groups(user):
    global groups
    if groups_last_update < time.time() - 60:
        group_list = await custom_objects_api.list_cluster_custom_object(
            group='user.openshift.io',
            plural='groups',
            version='v1',
        )
        groups = group_list.get('items', [])

    user_name = user['metadata']['name'] if isinstance(user, dict) else user
    user_groups = []
    for group in groups:
        if user_name in group.get('users', []):
            user_groups.append(group['metadata']['name'])
    return user_groups

async def get_proxy_user(request):
    email = request.headers.get('X-Forwarded-Email')
    user = request.headers.get('X-Forwarded-User')
    # In development get user from authentication
    if not user and os.environ.get('ENVIRONMENT') == 'development':
        user = await get_openshift_auth_user()
    if not user:
        raise web.HTTPUnauthorized(reason="No X-Forwarded-User header")

    if email:
        try:
            return await custom_objects_api.get_cluster_custom_object(
                group='user.openshift.io',
                name=email,
                plural='users',
                version='v1',
            )
        except kubernetes_asyncio.client.exceptions.ApiException as exception:
            if exception.status != 404:
                raise

    try:
        return await custom_objects_api.get_cluster_custom_object(
            group='user.openshift.io',
            name=user,
            plural='users',
            version='v1',
        )
    except kubernetes_asyncio.client.exceptions.ApiException as exception:
        if exception.status != 404:
            raise

    raise web.HTTPUnauthorized(reason=f"Unable to find user by name ({user}) or email ({email})")

async def get_service_namespaces(user, api_client):
    user_uid = user['metadata']['uid']
    user_namespace_name = 'user-' + re.sub(r'[^a-z0-9]', '-', user['metadata']['name'])

    namespace_list = await core_v1_api.list_namespace(
        label_selector=f"usernamespace.gpte.redhat.com/user-uid={user_uid}"
    )
    user_namespace = None
    service_namespaces = []
    for ns in namespace_list.items:
        name = ns.metadata.name
        requester = ns.metadata.annotations.get('openshift.io/requester')
        if name == user_namespace_name or name == f"{user_namespace_name}-1":
            user_namespace = {
                'name': name,
                'displayName': ns.metadata.annotations.get('openshift.io/display-name', f"User {requester}"),
                'requester': requester,
            }
        else:
            service_namespaces.append({
                'name': name,
                'displayName': ns.metadata.annotations.get('openshift.io/display-name', f"User {requester} (shared)"),
                'requester': requester,
            })
    service_namespaces.insert(0, user_namespace)
    return user_namespace, service_namespaces

async def get_user_session(request, user):
    authentication_header = request.headers.get('Authentication')
    if not authentication_header:
        raise web.HTTPUnauthorized(reason="No Authentication header")
    if not authentication_header.startswith('Bearer '):
        raise web.HTTPUnauthorized(reason="Authentication header is not a bearer token")
    token = authentication_header[7:]

    session = None
    if redis_connection:
        session_json = await redis_connection.get(token)
        if session_json:
            session = json.loads(session_json)
    else:
        cached_session = session_cache.get(token)
        if cached_session:
            session, expires_at = cached_session
            if expires_at <= time.monotonic():
                session_cache.pop(token, None)
                session = None

    if not session:
        raise web.HTTPUnauthorized(reason="Invalid bearer token, no session for token")
    elif session.get('user') != user['metadata']['name']:
        raise web.HTTPUnauthorized(reason="Invalid bearer token, user mismatch")
    return session

async def set_impersonation_for_request(api_client, session, request):
    """Set api_client headers for user impersonation if user is admin."""
    impersonate_user = request.headers.get('Impersonate-User')
    if impersonate_user and session.get('admin'):
        api_client.default_headers['Impersonate-User'] = impersonate_user
        api_client.default_headers.discard('Impersonate-Group')
        user_groups = await get_user_groups(impersonate_user)
        for group in user_groups:
            api_client.default_headers.add('Impersonate-Group', group)
        return user_groups

async def start_user_session(user, user_groups):
    session = {
        'user': user['metadata']['name'],
        'groups': user_groups,
        'roles': []
    }

    api_client = proxy_api_client(session)
    if await check_admin_access(api_client):
        session['admin'] = True
    elif await check_user_support_access(api_client):
        session['roles'].append('userSupport')

    session['catalogNamespaces'] = await get_catalog_namespaces(api_client)

    user_namespace, service_namespaces = await get_service_namespaces(user, api_client)
    session['userNamespace'] = user_namespace
    session['serviceNamespaces'] = service_namespaces

    token = random_string(32)
    if redis_connection:
        await redis_connection.setex(token, session_lifetime, json.dumps(session, separators=(',',':')))
    else:
        session_cache[token] = (session, time.monotonic() + session_lifetime)

    return api_client, session, token

def replace_template_variables(data, job_vars):
    """
    Replace Jinja2-like template variables in a data structure with values from job_vars.

    Template format: {{ job_vars.variable_name | default('default_value') }}
    Only replaces variables that exist in the job_vars dictionary.

    Args:
        data: The data structure (dict, list, str, etc.) to process
        job_vars: Dictionary containing variable values

    Returns:
        The data structure with template variables replaced where applicable
    """
    if isinstance(data, dict):
        return {key: replace_template_variables(value, job_vars) for key, value in data.items()}
    if isinstance(data, list):
        return [replace_template_variables(item, job_vars) for item in data]
    if isinstance(data, str):
        # Pattern to match both:
        # {{ job_vars.variable_name }} and
        # {{ job_vars.variable_name | default('default_value') }}
        pattern = r'\{\{\s*(job_vars\.[^|\s}]+)(?:\s*\|\s*default\([\'"]([^\'"]*)[\'"]?\))?\s*\}\}'

        def replace_match(match):
            var_name = match.group(1)
            default_value = match.group(2)  # The default value if present

            # If variable exists in job_vars, use it
            if var_name in job_vars:
                return str(job_vars[var_name])
            # If variable doesn't exist but there's a default value, use the default
            elif default_value is not None:
                return default_value
            else:
                # Return the original template unchanged (no variable and no default)
                return match.group(0)

        return re.sub(pattern, replace_match, data)
    return data

routes = web.RouteTableDef()
@routes.get('/auth/session')
async def get_auth_session(request):
    user = await get_proxy_user(request)
    user_groups = await get_user_groups(user)
    api_client, session, token = await start_user_session(user, user_groups)
    try:
        user_is_admin = session.get('admin', False)
        roles = session.get('roles', [])
        ret = {
            "admin": user_is_admin,
            "consoleURL": console_url,
            "groups": user_groups,
            "user": user['metadata']['name'],
            "fullName": user.get('fullName', ''),
            "token": token,
            "catalogNamespaces": session['catalogNamespaces'],
            "lifetime": session_lifetime,
            "serviceNamespaces": session['serviceNamespaces'],
            "userNamespace": session['userNamespace'],
            "roles": roles,
        }
        if not user_is_admin:
            ret['quota'] = {
                "services": 3,
            }
        if interface_name:
            ret['interface'] = interface_name

        audit_log('session_created', user=user['metadata']['name'], details={'admin': user_is_admin})
        return web.json_response(ret)
    finally:
        await api_client.close()

@routes.get('/auth/cli-redirect')
async def get_auth_cli_redirect(request):
    """CLI login endpoint. Called after OAuth flow completes.

    The browser has the _oauth2_proxy cookie at this point. This endpoint
    creates a session (via the normal OAuth proxy headers) and redirects
    to the CLI's localhost callback, POSTing the session token and proxy
    cookie so the CLI can use both for subsequent API calls.
    """
    callback = request.query.get('callback', '')
    parsed_callback = urlparse(callback) if callback else None
    if not parsed_callback or parsed_callback.scheme != 'http' or parsed_callback.hostname not in ('localhost', '127.0.0.1'):
        raise web.HTTPBadRequest(reason="Missing or invalid 'callback' parameter (must be http://localhost)")

    user = await get_proxy_user(request)
    user_groups = await get_user_groups(user)
    api_client, session, token = await start_user_session(user, user_groups)
    try:
        user_name = user['metadata']['name']

        # Collect all OAuth proxy cookies to forward to the CLI.
        # The cookie name is dynamic (based on hostname), so we send all of them.
        import html as html_module
        cookie_fields = ""
        for name, value in request.cookies.items():
            cookie_fields += f'  <input type="hidden" name="cookie_{html_module.escape(name)}" value="{html_module.escape(value)}">\n'

        html = f"""<!DOCTYPE html>
<html>
<head><title>Babylon CLI Login</title></head>
<body>
<p>Logging in as <strong>{html_module.escape(user_name)}</strong>... you can close this tab.</p>
<form id="f" method="POST" action="{html_module.escape(callback)}">
  <input type="hidden" name="token" value="{html_module.escape(token)}">
  <input type="hidden" name="user" value="{html_module.escape(user_name)}">
{cookie_fields}</form>
<script>document.getElementById('f').submit();</script>
</body>
</html>"""
        return web.Response(text=html, content_type='text/html')
    finally:
        await api_client.close()

@routes.get("/auth/users/{user_name}")
async def get_auth_users_info(request):
    user_name = request.match_info.get('user_name')
    puser = await get_proxy_user(request)
    session = await get_user_session(request, puser)
    api_client = proxy_api_client(session)
    test_api_client = None

    try:
        if not session.get('admin'):
            raise web.HTTPForbidden()

        test_api_client = HotfixKubeApiClient()
        test_api_client.default_headers['Impersonate-User'] = user_name

        user_groups = await get_user_groups(user_name)
        for group in user_groups:
            test_api_client.default_headers.add('Impersonate-Group', group)
        user_is_admin = await check_admin_access(test_api_client)
        roles = []
        if not user_is_admin:
            if await check_user_support_access(test_api_client):
                roles.append('userSupport')

        try:
            user = await custom_objects_api.get_cluster_custom_object(
                group='user.openshift.io',
                name=user_name,
                plural='users',
                version='v1',
            )
        except kubernetes_asyncio.client.exceptions.ApiException as exception:
            if exception.status == 404:
                raise web.HTTPNotFound()
            raise

        catalog_namespaces = await get_catalog_namespaces(test_api_client)
        user_namespace, service_namespaces = await get_service_namespaces(user, test_api_client)

        ret = {
            "admin": user_is_admin,
            "groups": user_groups,
            "roles": roles,
            "user": user_name,
            "catalogNamespaces": catalog_namespaces,
            "serviceNamespaces": service_namespaces,
            "userNamespace": user_namespace,
        }
        if not user_is_admin:
            ret['quota'] = {
                "services": 3,
            }
        return web.json_response(ret)
    finally:
        await api_client.close()
        if test_api_client:
            await test_api_client.close()

@routes.get("/api/ratings/request/{request_uid}")
async def provision_rating_get(request):
    request_uid = request.match_info.get('request_uid')
    user = await get_proxy_user(request)
    email = user['metadata']['name']
    headers = {
        "Authorization": f"Bearer {reporting_api_authorization_token}"
    }
    return await api_proxy(
        headers=headers,
        method="GET",
        url=f"{reporting_api}/rating/v1/request/{quote(request_uid, safe='')}/email/{quote(email, safe='')}",
    )

@routes.post("/api/ratings/request/{request_uid}")
async def provision_rating_post(request):
    request_uid = request.match_info.get('request_uid')
    user = await get_proxy_user(request)
    data = await request.json()
    data["email"] = user['metadata']['name']
    headers = {
        'Authorization': f"Bearer {reporting_api_authorization_token}",
        'Content-Type': 'application/json'
    }
    return await api_proxy(
        data=json.dumps(data),
        headers=headers,
        method="POST",
        url=f"{reporting_api}/rating/v1/request/{quote(request_uid, safe='')}",
    )


@routes.get("/api/user-manager/bookmarks")
async def bookmark_get(request):
    user = await get_proxy_user(request)
    email = user['metadata']['name']
    headers = {
        "Authorization": f"Bearer {reporting_api_authorization_token}"
    }
    return await api_proxy(
        headers=headers,
        method="GET",
        url=f"{reporting_api}/bookmark/v1/{quote(email, safe='')}",
    )

@routes.post("/api/user-manager/bookmarks")
async def bookmark_post(request):
    user = await get_proxy_user(request)
    data = await request.json()
    data["email"] = user['metadata']['name']
    headers = {
        'Authorization': f"Bearer {reporting_api_authorization_token}",
        'Content-Type': 'application/json'
    }
    return await api_proxy(
        data=json.dumps(data),
        headers=headers,
        method="POST",
        url=f"{reporting_api}/bookmark/v1/",
    )

@routes.delete("/api/user-manager/bookmarks")
async def bookmark_delete(request):
    user = await get_proxy_user(request)
    asset_uuid = request.query.get("asset_uuid")
    email = user['metadata']['name']
    headers = {
        "Authorization": f"Bearer {reporting_api_authorization_token}"
    }
    return await api_proxy(
        headers=headers,
        method="DELETE",
        url=f"{reporting_api}/bookmark/v1/{quote(email, safe='')}/{quote(asset_uuid, safe='')}",
    )

@routes.get("/api/ratings/catalogitem/{asset_uuid}")
async def catalog_item_rating_average(request):
    await get_proxy_user(request)
    asset_uuid = request.match_info.get('asset_uuid')
    headers = {
        "Authorization": f"Bearer {reporting_api_authorization_token}"
    }
    return await api_proxy(
        headers=headers,
        method="GET",
        url=f"{reporting_api}/rating/v1/catalog/{quote(asset_uuid, safe='')}",
    )

@routes.get("/api/ratings/catalogitem/{asset_uuid}/history")
async def provision_rating_get_history(request):
    asset_uuid = request.match_info.get('asset_uuid')
    user = await get_proxy_user(request)
    session = await get_user_session(request, user)
    if not session.get('admin'):
        raise web.HTTPForbidden()
    headers = {
        "Authorization": f"Bearer {reporting_api_authorization_token}"
    }
    return await api_proxy(
        headers=headers,
        method="GET",
        url=f"{reporting_api}/rating/v1/catalog/{quote(asset_uuid, safe='')}/history",
    )

@routes.get("/api/ratings/list")
async def ratings_list(request):
    await get_proxy_user(request)
    query_params = "&".join(f"{key}={value}" for key, value in request.query.items())
    queryString = f"?{urlencode(dict(request.query))}" if request.query else ""
    headers = {
        "Authorization": f"Bearer {reporting_api_authorization_token}"
    }
    return await api_proxy(
        headers=headers,
        method="GET",
        url=f"{reporting_api}/rating/v1/list{queryString}",
    )

@routes.get("/api/admin/incidents")
async def incidents_get(request):
    await get_proxy_user(request)
    return await api_proxy(
        headers=request.headers,
        method="GET",
        params=request.query,
        url=f"{admin_api}/api/admin/v1/incidents",
    )

@routes.post("/api/admin/incidents")
async def create_incident(request):
    user = await get_proxy_user(request)
    session = await get_user_session(request, user)
    if not session.get('admin'):
        raise web.HTTPForbidden()
    data = await request.json()
    return await api_proxy(
        data=json.dumps(data),
        headers=request.headers,
        method="POST",
        url=f"{admin_api}/api/admin/v1/incidents",
    )

@routes.post("/api/admin/incidents/{incident_id}")
async def update_incident(request):
    incident_id = request.match_info.get('incident_id')
    user = await get_proxy_user(request)
    session = await get_user_session(request, user)
    if not session.get('admin'):
        raise web.HTTPForbidden()
    data = await request.json()
    return await api_proxy(
        data=json.dumps(data),
        headers=request.headers,
        method="POST",
        url=f"{admin_api}/api/admin/v1/incidents/{quote(incident_id, safe='')}",
    )

@routes.post("/api/admin/workshop/support")
async def create_support(request):
    user = await get_proxy_user(request)
    session = await get_user_session(request, user)

    data = await request.json()
    data["email"] = user['metadata']['name']

    impersonate_user = request.headers.get('Impersonate-User')
    if impersonate_user and session.get('admin'):
        data["email"] = impersonate_user
    else:
        data["email"] = user['metadata']['name']

    return await api_proxy(
        data=json.dumps(data),
        headers=request.headers,
        method="POST",
        url=f"{admin_api}/api/admin/v1/workshop/support",
    )

# Salesforce search is meant for picking a specific account/campaign/project
# while ordering, not for browsing the CRM. Searches must be specific
# (minimum length, no wildcard characters) and results are capped.
SFDC_SALES_TYPES = ('campaign', 'project', 'opportunity')
SFDC_SEARCH_MIN_LENGTH = int(os.environ.get('SFDC_SEARCH_MIN_LENGTH', 3))
SFDC_SEARCH_MAX_LENGTH = 100
SFDC_SEARCH_MAX_RESULTS = int(os.environ.get('SFDC_SEARCH_MAX_RESULTS', 25))
SFDC_SEARCH_DISALLOWED_CHARS = re.compile(r"[%_*?\\'\"]")
SFDC_ACCOUNT_ID_RE = re.compile(r'^[A-Za-z0-9]{1,40}$')


def sfdc_sales_type(request, required=False):
    sales_type = request.query.get('sales_type')
    if not sales_type:
        if required:
            raise web.HTTPBadRequest(reason="sales_type is required")
        return None
    if sales_type not in SFDC_SALES_TYPES:
        raise web.HTTPBadRequest(reason="Invalid sales_type")
    return sales_type


def sfdc_search_value(value):
    """Return the normalized search term, or None if it is too broad to send upstream."""
    value = (value or '').strip()
    if len(value) > SFDC_SEARCH_MAX_LENGTH:
        raise web.HTTPBadRequest(reason="Search value is too long")
    if SFDC_SEARCH_DISALLOWED_CHARS.search(value):
        return None
    if len(value) < SFDC_SEARCH_MIN_LENGTH:
        return None
    return value


@routes.get("/api/salesforce/accounts")
async def list_sfdc_accounts(request):
    user = await get_proxy_user(request)
    sales_type = sfdc_sales_type(request, required=True)
    value = sfdc_search_value(request.query.get("value"))
    if value is None:
        return web.json_response({"items": []})

    headers = {
        "Authorization": f"Bearer {reporting_api_authorization_token}"
    }
    params = {"sales_type": sales_type, "value": value}
    async with aiohttp.ClientSession() as session:
        async with session.get(
            f"{reporting_api}/search/accounts?{urlencode(params)}",
            headers=headers,
            allow_redirects=False,
        ) as resp:
            if resp.status != 200:
                logging.warning(f"Salesforce account search failed ({resp.status})")
                raise web.HTTPBadGateway(reason=f"Salesforce search failed: {resp.status}")
            data = await resp.json()

    items = data.get('items') if isinstance(data, dict) else None
    if not isinstance(items, list):
        items = []
    audit_log('sfdc_account_search', user=user['metadata']['name'], details={
        'sales_type': sales_type,
        'results': len(items),
    })
    return web.json_response({"items": items[:SFDC_SEARCH_MAX_RESULTS]})

@routes.get("/api/salesforce/accounts/{account_id}")
async def list_sfdc_account_items(request):
    await get_proxy_user(request)
    account_id = request.match_info.get('account_id')
    if not SFDC_ACCOUNT_ID_RE.match(account_id or ''):
        raise web.HTTPBadRequest(reason="Invalid Salesforce account id")
    headers = {
        "Authorization": f"Bearer {reporting_api_authorization_token}"
    }
    params = {"account_id": account_id}
    salesType = sfdc_sales_type(request)
    if salesType:
        params["sales_type"] = salesType
    return await api_proxy(
        headers=headers,
        method="GET",
        url=f"{reporting_api}/search/accounts/sfdc?{urlencode(params)}",
    )

@routes.get("/api/salesforce/{salesforce_id}")
async def salesforce_id_validation(request):
    await get_proxy_user(request)
    salesforce_id = request.match_info.get('salesforce_id')
    headers = {
        "Authorization": f"Bearer {reporting_api_authorization_token}"
    }
    params = {"salesforce_id": salesforce_id}
    salesType = sfdc_sales_type(request)
    if salesType:
        params["sales_type"] = salesType
    return await api_proxy(
        headers=headers,
        method="GET",
        url=f"{reporting_api}/sales_validation/check?{urlencode(params)}",
    )

# Expects a request body with the following structure:
# {
#   [
#     {
#       "kind": "OcpSandbox", # The kind of the resource to check availability for
#       "annotations": {
#         "virt": "true" # Example of an annotation that is used to determine the resource pool
#       }
#     }
#   ]
# }
@routes.post("/api/{agnosticv_name}/check-availability")
async def catalog_item_check_availability(request):
    agnosticv_name = request.match_info.get('agnosticv_name')
    # TODO: Look if there is a resourcePool that is available for this catalog item
    agnosticv_component = await custom_objects_api.get_namespaced_custom_object(
        group = 'gpte.redhat.com',
        name = agnosticv_name,
        namespace = 'babylon-config',
        plural = 'agnosticvcomponents',
        version = 'v1',
    )
    spec = agnosticv_component.get('spec')
    if not spec:
        raise web.HTTPNotFound(reason="AgnosticV component has no spec")
    definition = spec.get('definition')
    if not definition:
        raise web.HTTPNotFound(reason="AgnosticV component has no definition")
    meta = definition.get('__meta__')
    if not meta:
        raise web.HTTPNotFound(reason="AgnosticV component has no __meta__ section")
    sandboxes = meta.get('sandboxes')
    if not sandboxes:
        raise web.HTTPNotFound(reason="AgnosticV component has no sandboxes defined")

    # Get request data (array of objects)
    request_data = await request.json()

    # Process each request object in the array
    resources = []
    for request_obj in request_data:
        request_kind = request_obj.get('kind')
        annotations = request_obj.get('annotations', {})

        # Prepend 'job_vars.param_selector_' to each annotation key
        job_vars = {f"job_vars.param_selector_{key}": value for key, value in annotations.items()}

        # Find matching sandbox for this request's kind
        for sandbox in sandboxes:
            if sandbox.get('kind') == request_kind:
                # Deep copy the sandbox to avoid modifying the original
                sandbox_copy = copy.deepcopy(sandbox)
                # Replace all template variables in the sandbox with this request's variables
                sandbox_copy = replace_template_variables(sandbox_copy, job_vars)
                # Create processed request object with the modified sandbox
                resources.append(sandbox_copy)

    # First, get access token from login endpoint
    async with aiohttp.ClientSession() as session:
        login_headers = {
            "Authorization": f"Bearer {sandbox_api_authorization_token}"
        }
        async with session.get(f"{sandbox_api}/api/v1/login", headers=login_headers) as login_resp:
            if login_resp.status != 200:
                raise web.HTTPInternalServerError(reason=f"Failed to login to sandbox API: {login_resp.status}")
            login_data = await login_resp.json()
            access_token = login_data.get("access_token")

            if not access_token:
                raise web.HTTPInternalServerError(reason="Failed to get access token from sandbox API")

    # Use access token for placements/dry-run endpoint
    headers = {
        "Authorization": f"Bearer {access_token}",
        "Content-Type": "application/json"
    }
    return await api_proxy(
        headers=headers,
        data=json.dumps({"resources": resources}),
        method="POST",
        url=f"{sandbox_api}/api/v1/placements/dry-run",
    )

@routes.get("/api/sandbox/ocp-shared-cluster-configurations/{name}/placements")
async def sandbox_cluster_placements(request):
    user = await get_proxy_user(request)
    session = await get_user_session(request, user)
    if not session.get('admin'):
        raise web.HTTPForbidden()

    cluster_name = request.match_info.get('name')

    async with aiohttp.ClientSession() as http_session:
        login_headers = {
            "Authorization": f"Bearer {shared_cluster_manager_token}"
        }
        async with http_session.get(f"{sandbox_api}/api/v1/login", headers=login_headers) as login_resp:
            if login_resp.status != 200:
                raise web.HTTPInternalServerError(reason=f"Failed to login to sandbox API: {login_resp.status}")
            login_data = await login_resp.json()
            access_token = login_data.get("access_token")
            if not access_token:
                raise web.HTTPInternalServerError(reason="Failed to get access token from sandbox API")

    headers = {
        "Authorization": f"Bearer {access_token}",
    }
    return await api_proxy(
        headers=headers,
        method="GET",
        url=f"{sandbox_api}/api/v1/ocp-shared-cluster-configurations/{quote(cluster_name, safe='')}/placements",
    )

@routes.get("/api/sandbox/ocp-shared-cluster-configurations/{name}")
async def sandbox_cluster_config(request):
    user = await get_proxy_user(request)
    session = await get_user_session(request, user)
    if not session.get('admin'):
        raise web.HTTPForbidden()

    cluster_name = request.match_info.get('name')

    async with aiohttp.ClientSession() as http_session:
        login_headers = {
            "Authorization": f"Bearer {shared_cluster_manager_token}"
        }
        async with http_session.get(f"{sandbox_api}/api/v1/login", headers=login_headers) as login_resp:
            if login_resp.status != 200:
                raise web.HTTPInternalServerError(reason=f"Failed to login to sandbox API: {login_resp.status}")
            login_data = await login_resp.json()
            access_token = login_data.get("access_token")
            if not access_token:
                raise web.HTTPInternalServerError(reason="Failed to get access token from sandbox API")

    headers = {
        "Authorization": f"Bearer {access_token}",
    }
    return await api_proxy(
        headers=headers,
        method="GET",
        url=f"{sandbox_api}/api/v1/ocp-shared-cluster-configurations/{quote(cluster_name, safe='')}",
    )

@routes.get("/api/catalog_item/metrics/{asset_uuid}")
async def catalog_item_metrics(request):
    await get_proxy_user(request)
    asset_uuid = request.match_info.get('asset_uuid')
    headers = {
        "Authorization": f"Bearer {reporting_api_authorization_token}"
    }
    return await api_proxy(
        headers=headers,
        method="GET",
        url=f"{reporting_api}/catalog_item/metrics/{quote(asset_uuid, safe='')}?use_cache=true",
    )

@routes.get("/api/catalog_incident/active-incidents")
async def catalog_item_active_incidents(request):
    await get_proxy_user(request)
    stage = request.query.get("stage")
    queryString = ""
    if stage:
        queryString = f"?{urlencode({'stage': stage})}"
    headers = {
        "Authorization": f"Bearer {reporting_api_authorization_token}"
    }
    return await api_proxy(
        headers=headers,
        method="GET",
        url=f"{reporting_api}/catalog_incident/active-incidents{queryString}",
    )

@routes.get("/api/catalog_incident/last-incident/{asset_uuid}/{stage}")
async def catalog_item_last_incident(request):
    await get_proxy_user(request)
    asset_uuid = request.match_info.get('asset_uuid')
    stage = request.match_info.get('stage')
    headers = {
        "Authorization": f"Bearer {reporting_api_authorization_token}"
    }
    return await api_proxy(
        headers=headers,
        method="GET",
        url=f"{reporting_api}/catalog_incident/last-incident/{quote(asset_uuid, safe='')}/{quote(stage, safe='')}",
    )

@routes.post("/api/catalog_incident/incidents/{asset_uuid}/{stage}")
async def catalog_item_incidents(request):
    user = await get_proxy_user(request)
    session = await get_user_session(request, user)
    if not session.get('admin'):
        raise web.HTTPForbidden()
    asset_uuid = request.match_info.get('asset_uuid')
    stage = request.match_info.get('stage')
    data = await request.json()
    headers = {
        'Authorization': f"Bearer {reporting_api_authorization_token}",
        'Content-Type': 'application/json'
    }
    return await api_proxy(
        headers=headers,
        method="POST",
        data=json.dumps(data),
        url=f"{reporting_api}/catalog_incident/incidents/{quote(asset_uuid, safe='')}/{quote(stage, safe='')}",
    )

@routes.post("/api/external_item/{asset_uuid}/request")
async def external_item_request(request):
    asset_uuid = request.match_info.get('asset_uuid')
    data = await request.json()
    user = await get_proxy_user(request)
    data["ordered_by"] = user['metadata']['name']
    headers = {
        'Authorization': f"Bearer {reporting_api_authorization_token}",
        'Content-Type': 'application/json'
    }
    return await api_proxy(
        headers=headers,
        method="POST",
        data=json.dumps(data),
        url=f"{reporting_api}/external_item/{quote(asset_uuid, safe='')}/request",
    )

def jira_configured():
    return bool(jira_client_id and jira_client_secret and jira_cloud_id)


def jira_api_url(path):
    return f"{atlassian_api_url}/ex/jira/{jira_cloud_id}{path}"


def confluence_api_url(path):
    return f"{atlassian_api_url}/ex/confluence/{jira_cloud_id}{path}"


async def _jira_access_token(session):
    """Return a cached service-account access token, fetching a new one shortly before expiry."""
    async with jira_oauth_token_lock:
        if jira_oauth_token['access_token'] and time.time() < jira_oauth_token['expires_at']:
            return jira_oauth_token['access_token']
        async with session.post(
            atlassian_token_url,
            json={
                "grant_type": "client_credentials",
                "client_id": jira_client_id,
                "client_secret": jira_client_secret,
            },
        ) as resp:
            if resp.status != 200:
                logging.error(f"Atlassian OAuth token request failed ({resp.status}): {await resp.text()}")
                raise web.HTTPBadGateway(reason="Failed to authenticate with Atlassian")
            data = await resp.json()
        jira_oauth_token['access_token'] = data['access_token']
        jira_oauth_token['expires_at'] = time.time() + int(data.get('expires_in', 3600)) - 60
        return jira_oauth_token['access_token']


async def jira_auth_headers(session):
    return {
        "Authorization": f"Bearer {await _jira_access_token(session)}",
        "Accept": "application/json",
        "Content-Type": "application/json",
    }


async def _jira_lookup_user(email, jira_headers, session):
    """Return the Jira user ({accountId, displayName, ...}) for an email address, or None.

    Jira's user search is a fuzzy prefix match on display name and email, so the
    first result is not necessarily the requester. Prefer an active Atlassian
    (human) account whose email matches exactly; only fall back to a lone active
    Atlassian result, which covers users whose email is hidden by their profile
    visibility settings. App/customer accounts are never used as the reporter.
    """
    if not email:
        return None
    async with session.get(
        jira_api_url("/rest/api/3/user/search"),
        headers=jira_headers,
        params={"query": email, "maxResults": 10},
    ) as resp:
        if resp.status != 200:
            logging.warning(f"Jira user lookup failed for {email}: {resp.status}")
            return None
        results = await resp.json()

    candidates = [
        u for u in (results or [])
        if u.get('accountId') and u.get('active', True) and u.get('accountType', 'atlassian') == 'atlassian'
    ]
    for candidate in candidates:
        if (candidate.get('emailAddress') or '').lower() == email.lower():
            return candidate
    if len(candidates) == 1 and not candidates[0].get('emailAddress'):
        return candidates[0]
    logging.warning(f"Jira user not found for email: {email} ({len(results or [])} fuzzy results)")
    return None


async def _jira_lookup_account_id(email, jira_headers, session):
    """Return the Jira accountId for an email address, or None if not found."""
    jira_user = await _jira_lookup_user(email, jira_headers, session)
    return jira_user['accountId'] if jira_user else None


# Fields that enrich a WGR ticket but must never prevent it from being created.
# If Jira rejects any of them (e.g. the integration account lacks the
# "Modify Reporter" permission or a field is missing from the create screen),
# they are dropped and creation is retried.
_JIRA_WGR_OPTIONAL_FIELDS = {
    'reporter', 'priority', 'duedate',
    'customfield_10317', 'customfield_10674', 'customfield_10933', 'customfield_10951',
}


async def _jira_create_issue(jira_fields, jira_headers, session):
    """Create a Jira issue, dropping optional fields that Jira rejects."""
    fields = dict(jira_fields)
    while True:
        async with session.post(
            jira_api_url("/rest/api/3/issue"),
            headers=jira_headers,
            data=json.dumps({"fields": fields}),
        ) as resp:
            if resp.status in (200, 201):
                return await resp.json(), fields
            error_body = await resp.text()
        rejected = set()
        if resp.status == 400:
            try:
                rejected = set((json.loads(error_body).get('errors') or {}).keys())
            except (ValueError, AttributeError):
                rejected = set()
        droppable = rejected & (_JIRA_WGR_OPTIONAL_FIELDS | {jira_request_type_field}) & set(fields)
        if not rejected or rejected - droppable:
            logging.error(f"Jira API error ({resp.status}): {error_body}")
            raise web.HTTPBadGateway(reason=f"Failed to create Jira ticket: {resp.status}")
        logging.warning(f"Jira rejected optional fields {sorted(droppable)}, retrying without them: {error_body}")
        for field in droppable:
            fields.pop(field, None)


async def _jira_wgr_request_type_id(jira_headers, session):
    """Return the JSM request type id for WGR tickets, or None if it cannot be resolved.

    Uses JIRA_WGR_REQUEST_TYPE_ID when set. Otherwise finds the service desk for
    jira_project_key and the request type named jira_wgr_request_type_name, and
    caches the id for the life of the process. A failed lookup is not cached, so
    the next ticket retries it.
    """
    global jira_wgr_request_type_id
    if jira_wgr_request_type_id:
        return jira_wgr_request_type_id

    async with session.get(
        jira_api_url("/rest/servicedeskapi/servicedesk"),
        headers=jira_headers,
        params={"limit": 100},
    ) as resp:
        if resp.status != 200:
            logging.warning(f"JSM service desk lookup failed ({resp.status}); WGR ticket will have no request type")
            return None
        service_desks = (await resp.json()).get('values') or []
    service_desk_id = next(
        (sd.get('id') for sd in service_desks if sd.get('projectKey') == jira_project_key), None
    )
    if not service_desk_id:
        logging.warning(f"No JSM service desk found for project {jira_project_key}; WGR ticket will have no request type")
        return None

    async with session.get(
        jira_api_url(f"/rest/servicedeskapi/servicedesk/{quote(str(service_desk_id), safe='')}/requesttype"),
        headers=jira_headers,
        params={"searchQuery": jira_wgr_request_type_name, "limit": 50},
    ) as resp:
        if resp.status != 200:
            logging.warning(f"JSM request type lookup failed ({resp.status}); WGR ticket will have no request type")
            return None
        request_types = (await resp.json()).get('values') or []
    wanted = jira_wgr_request_type_name.strip().lower()
    request_type_id = next(
        (rt.get('id') for rt in request_types if (rt.get('name') or '').strip().lower() == wanted), None
    )
    if not request_type_id:
        logging.warning(
            f"JSM request type '{jira_wgr_request_type_name}' not found in project {jira_project_key}; "
            "WGR ticket will have no request type"
        )
        return None
    jira_wgr_request_type_id = str(request_type_id)
    return jira_wgr_request_type_id


def _jira_requester_paragraph(requester_email, requester_jira_user):
    """ADF paragraph identifying the requester, with an @mention when the Jira user is known."""
    content = [{"type": "text", "text": "Requester: ", "marks": [{"type": "strong"}]}]
    if requester_jira_user:
        display_name = requester_jira_user.get('displayName') or requester_email
        content.append({
            "type": "mention",
            "attrs": {"id": requester_jira_user['accountId'], "text": f"@{display_name}"},
        })
        content.append({"type": "text", "text": f" ({requester_email})"})
    else:
        content.append({"type": "text", "text": requester_email})
    return {"type": "paragraph", "content": content}


_DELIVERY_MODE_MAP = {
    "on-site": "ILT",
    "hybrid": "ILT",
    "virtual": "VT",
    "online": "VT",
    "role": "ROLE",
}

_WGR_JIRA_TICKET_ID_ANNOTATION = 'demo.redhat.com/jira-ticket-id'
_WGR_JIRA_TICKET_URL_ANNOTATION = 'demo.redhat.com/jira-ticket-url'
_WGR_JIRA_TICKET_CLAIM_ANNOTATION = 'demo.redhat.com/jira-ticket-requested-at'


def _annotation_patch_path(key):
    return '/metadata/annotations/' + key.replace('~', '~0').replace('/', '~1')


async def _claim_wgr_for_jira_ticket(request, session):
    """Fetch the caller's WhiteGloveRequest and atomically mark it as having a ticket requested.

    The WGR is read and patched with the caller's impersonated credentials, so
    Kubernetes RBAC decides whether they own it. A WGR may only ever get one
    ticket: if it already has a ticket or a pending claim the request is refused,
    and the claim patch is conditioned on resourceVersion so concurrent calls
    cannot both succeed.
    """
    try:
        body = await request.json()
    except Exception:
        raise web.HTTPBadRequest(reason="Invalid JSON body")
    namespace = body.get('namespace') if isinstance(body, dict) else None
    name = body.get('name') if isinstance(body, dict) else None
    if not isinstance(namespace, str) or not isinstance(name, str) or not namespace or not name:
        raise web.HTTPBadRequest(reason="namespace and name of the WhiteGloveRequest are required")

    api_client = proxy_api_client(session)
    custom_api = kubernetes_asyncio.client.CustomObjectsApi(api_client)
    try:
        try:
            wgr = await custom_api.get_namespaced_custom_object(
                group='babylon.gpte.redhat.com', version='v1', namespace=namespace,
                plural='whitegloverequests', name=name,
            )
        except kubernetes_asyncio.client.exceptions.ApiException as exception:
            if exception.status in (401, 403, 404):
                raise web.HTTPForbidden(reason="Access to this WhiteGloveRequest is not permitted")
            raise

        metadata = wgr.get('metadata', {})
        annotations = metadata.get('annotations') or {}
        if annotations.get(_WGR_JIRA_TICKET_ID_ANNOTATION) or annotations.get(_WGR_JIRA_TICKET_CLAIM_ANNOTATION):
            raise web.HTTPConflict(reason="A Jira ticket has already been requested for this WhiteGloveRequest")

        claimed_at = datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')
        patch = [{"op": "test", "path": "/metadata/resourceVersion", "value": metadata.get('resourceVersion')}]
        if 'annotations' in metadata and metadata['annotations'] is not None:
            patch.append({"op": "add", "path": _annotation_patch_path(_WGR_JIRA_TICKET_CLAIM_ANNOTATION), "value": claimed_at})
        else:
            patch.append({"op": "add", "path": "/metadata/annotations", "value": {_WGR_JIRA_TICKET_CLAIM_ANNOTATION: claimed_at}})
        try:
            await custom_api.patch_namespaced_custom_object(
                group='babylon.gpte.redhat.com', version='v1', namespace=namespace,
                plural='whitegloverequests', name=name, body=patch,
            )
        except kubernetes_asyncio.client.exceptions.ApiException as exception:
            if exception.status in (409, 422):
                raise web.HTTPConflict(reason="A Jira ticket has already been requested for this WhiteGloveRequest")
            if exception.status in (401, 403, 404):
                raise web.HTTPForbidden(reason="Access to this WhiteGloveRequest is not permitted")
            raise
    finally:
        await api_client.close()
    return wgr


async def _patch_wgr_annotations(session, wgr, ops):
    api_client = proxy_api_client(session)
    try:
        await kubernetes_asyncio.client.CustomObjectsApi(api_client).patch_namespaced_custom_object(
            group='babylon.gpte.redhat.com', version='v1', namespace=wgr['metadata']['namespace'],
            plural='whitegloverequests', name=wgr['metadata']['name'], body=ops,
        )
    finally:
        await api_client.close()


@routes.post("/api/jira/wgr")
async def create_jira_wgr_ticket(request):
    """Create the Jira ticket for one of the caller's WhiteGloveRequests.

    The ticket content comes from the stored WGR spec, not the request body,
    and each WGR can only get a single ticket.
    """
    user = await get_proxy_user(request)
    session = await get_user_session(request, user)

    if not jira_configured():
        raise web.HTTPServiceUnavailable(reason="Jira integration is not configured")

    wgr = await _claim_wgr_for_jira_ticket(request, session)
    try:
        ticket_key, ticket_url = await _create_jira_wgr_ticket(request, user, wgr)
    except BaseException:
        try:
            await _patch_wgr_annotations(session, wgr, [
                {"op": "remove", "path": _annotation_patch_path(_WGR_JIRA_TICKET_CLAIM_ANNOTATION)},
            ])
        except Exception:
            logging.exception(f"Failed to release Jira ticket claim on WGR {wgr['metadata']['namespace']}/{wgr['metadata']['name']}")
        raise

    try:
        await _patch_wgr_annotations(session, wgr, [
            {"op": "add", "path": _annotation_patch_path(_WGR_JIRA_TICKET_ID_ANNOTATION), "value": ticket_key},
            {"op": "add", "path": _annotation_patch_path(_WGR_JIRA_TICKET_URL_ANNOTATION), "value": ticket_url},
        ])
    except Exception:
        # The ticket exists; the claim annotation stays so no duplicate is created.
        logging.exception(f"Failed to record Jira ticket {ticket_key} on WGR {wgr['metadata']['namespace']}/{wgr['metadata']['name']}")

    return web.json_response({"key": ticket_key, "url": ticket_url})


async def _create_jira_wgr_ticket(request, user, wgr):
    data = wgr.get('spec') or {}
    display_name = data.get('displayName', 'White Glove Request')
    requester_email = request.headers.get('X-Forwarded-Email') or user['metadata']['name']

    catalog_item_names_list = data.get('catalogItemNames') or []
    catalog_namespace = data.get('catalogItemNamespace', '')
    if catalog_item_names_list:
        catalog_items_str = ', '.join(f"{catalog_namespace}/{name}" for name in catalog_item_names_list)
    else:
        catalog_items_str = 'N/A (consultation)'

    sf_ids_str = ''
    if data.get('salesforceItems'):
        sf_ids_str = ', '.join(f"{item['type']}: {item['id']}" for item in data['salesforceItems'])

    description_lines = [
        f"Catalog Item: {catalog_items_str}",
        f"Activity: {data.get('activity', 'N/A')}",
        f"Purpose: {data.get('purpose', 'N/A')}",
    ]
    if data.get('explanation'):
        description_lines.append(f"Explanation: {data['explanation']}")
    description_lines.append(f"Number of Users: {data.get('numberOfUsers', 'N/A')}")
    if data.get('deliveryMode'):
        description_lines.append(f"Delivery Mode: {data['deliveryMode']}")
    if data.get('audienceType'):
        description_lines.append(f"Audience Type: {data['audienceType']}")
    if data.get('eventDate'):
        description_lines.append(f"Event Start: {data['eventDate']}")
    if data.get('eventEndDate'):
        description_lines.append(f"Event End: {data['eventEndDate']}")
    if sf_ids_str:
        description_lines.append(f"Salesforce IDs: {sf_ids_str}")
    if data.get('shareWith'):
        description_lines.append(f"Shared With: {', '.join(data['shareWith'])}")
    if data.get('notes'):
        description_lines.append(f"\nNotes:\n{data['notes']}")

    description_text = '\n'.join(description_lines)

    labels = ['whiteglove', 'whiteglove-pending']
    if len(catalog_item_names_list) > 1:
        labels.append('whiteglove-multi-asset')
    if not catalog_item_names_list:
        labels.append('whiteglove-consultation')
    if data.get('audienceType'):
        labels.append(f"wgr-audience-{data['audienceType']}")
    short_notice = False
    event_date_str = data.get('eventDate')
    if event_date_str:
        event_date = datetime.fromisoformat(event_date_str.replace('Z', '+00:00'))
        if (event_date - datetime.now(timezone.utc)).days < 14:
            labels.append('whiteglove-short-notice')
            short_notice = True

    async with aiohttp.ClientSession() as session:
        jira_headers = await jira_auth_headers(session)
        # Look up Jira accountIds for requester and shareWith users
        requester_jira_user = await _jira_lookup_user(requester_email, jira_headers, session)
        requester_account_id = requester_jira_user['accountId'] if requester_jira_user else None

        share_with_emails = data.get('shareWith') or []
        participant_account_ids = []
        if requester_account_id:
            participant_account_ids.append(requester_account_id)
        for email in share_with_emails:
            acct = await _jira_lookup_account_id(email, jira_headers, session)
            if acct and acct not in participant_account_ids:
                participant_account_ids.append(acct)

        jira_fields = {
            "project": {"key": jira_project_key},
            "summary": f"[WGR] {display_name}",
            "description": {
                "type": "doc",
                "version": 1,
                "content": [
                    _jira_requester_paragraph(requester_email, requester_jira_user),
                    {"type": "paragraph", "content": [{"type": "text", "text": description_text}]},
                ],
            },
            "issuetype": {"name": "Task"},
            "labels": labels,
            "priority": {"name": "High" if short_notice else "Medium"},
        }

        if requester_account_id:
            jira_fields["reporter"] = {"accountId": requester_account_id}

        if participant_account_ids:
            jira_fields["customfield_10317"] = [{"accountId": a} for a in participant_account_ids]

        if data.get('purpose'):
            jira_fields["customfield_10674"] = data['purpose']

        if event_date_str:
            jira_fields["duedate"] = event_date_str[:10]  # YYYY-MM-DD

        delivery_mode_raw = (data.get('deliveryMode') or '').lower()
        jira_delivery_mode = _DELIVERY_MODE_MAP.get(delivery_mode_raw)
        if jira_delivery_mode:
            jira_fields["customfield_10951"] = [{"value": jira_delivery_mode}]

        if sf_ids_str:
            jira_fields["customfield_10933"] = sf_ids_str

        request_type_id = await _jira_wgr_request_type_id(jira_headers, session)
        if request_type_id:
            jira_fields[jira_request_type_field] = request_type_id

        result, created_fields = await _jira_create_issue(jira_fields, jira_headers, session)
        if request_type_id and jira_request_type_field not in created_fields:
            logging.warning(f"Jira rejected request type {request_type_id}; WGR ticket {result.get('key')} has no request type")

    ticket_key = result['key']
    ticket_url = f"{jira_base_url}/browse/{ticket_key}"

    audit_log('jira_ticket_created', user=requester_email, details={
        'ticket': ticket_key,
        'display_name': display_name,
        'wgr': f"{wgr['metadata']['namespace']}/{wgr['metadata']['name']}",
        'reporter_account_id': created_fields.get('reporter', {}).get('accountId'),
        'request_type_id': created_fields.get(jira_request_type_field),
    })

    return ticket_key, ticket_url

async def _authorize_jira_issue_read(request, session, issue_key):
    """Ensure the session user may read issue_key.

    The Jira integration uses a service account that can read every ticket in
    the project, so the API must enforce access itself. Admins may read any
    ticket. Anyone else must name the WhiteGloveRequest that references the
    ticket; it is fetched as that user, so Kubernetes RBAC decides whether they
    own it, and its jira-ticket-id annotation must match issue_key.
    """
    if session.get('admin'):
        return

    namespace = request.query.get('namespace')
    name = request.query.get('name')
    if not namespace or not name:
        raise web.HTTPForbidden(reason="Access to this Jira issue is not permitted")

    api_client = proxy_api_client(session)
    try:
        wgr = await kubernetes_asyncio.client.CustomObjectsApi(api_client).get_namespaced_custom_object(
            group='babylon.gpte.redhat.com',
            version='v1',
            namespace=namespace,
            plural='whitegloverequests',
            name=name,
        )
    except kubernetes_asyncio.client.exceptions.ApiException as exception:
        if exception.status in (401, 403, 404):
            raise web.HTTPForbidden(reason="Access to this Jira issue is not permitted")
        raise
    finally:
        await api_client.close()

    annotations = wgr.get('metadata', {}).get('annotations') or {}
    if annotations.get('demo.redhat.com/jira-ticket-id') != issue_key:
        raise web.HTTPForbidden(reason="Access to this Jira issue is not permitted")

@routes.get("/api/jira/issue/{issue_key}")
async def get_jira_issue_details(request):
    user = await get_proxy_user(request)
    session = await get_user_session(request, user)

    if not jira_configured():
        raise web.HTTPServiceUnavailable(reason="Jira integration is not configured")

    issue_key = request.match_info.get('issue_key')
    if not re.match(r'^[A-Z][A-Z0-9]+-\d+$', issue_key):
        raise web.HTTPBadRequest(reason="Invalid Jira issue key format")
    if not issue_key.startswith(f"{jira_project_key}-"):
        raise web.HTTPForbidden(reason="Access to this Jira issue is not permitted")

    await _authorize_jira_issue_read(request, session, issue_key)

    async with aiohttp.ClientSession() as http_session:
        headers = await jira_auth_headers(http_session)
        async with http_session.get(
            jira_api_url(f"/rest/api/3/issue/{issue_key}?fields=assignee,status"),
            headers=headers,
        ) as issue_resp:
            if issue_resp.status == 404:
                raise web.HTTPNotFound(reason=f"Jira issue {issue_key} not found")
            if issue_resp.status != 200:
                error_body = await issue_resp.text()
                logging.error(f"Jira API error fetching issue ({issue_resp.status}): {error_body}")
                raise web.HTTPBadGateway(reason=f"Failed to fetch Jira issue: {issue_resp.status}")
            issue_data = await issue_resp.json()

        async with http_session.get(
            jira_api_url(f"/rest/api/3/issue/{issue_key}/comment?orderBy=-created"),
            headers=headers,
        ) as comments_resp:
            if comments_resp.status != 200:
                error_body = await comments_resp.text()
                logging.error(f"Jira API error fetching comments ({comments_resp.status}): {error_body}")
                raise web.HTTPBadGateway(reason=f"Failed to fetch Jira comments: {comments_resp.status}")
            comments_data = await comments_resp.json()

    assignee_field = issue_data.get('fields', {}).get('assignee')
    status_field = issue_data.get('fields', {}).get('status')
    assignee = None
    if assignee_field:
        assignee = {
            "displayName": assignee_field.get('displayName'),
        }

    comments = []
    for comment in comments_data.get('comments', []):
        body_content = comment.get('body', {}).get('content', [])
        body_text = ''
        for block in body_content:
            for inline in block.get('content', []):
                if inline.get('type') == 'text':
                    body_text += inline.get('text', '')
        comments.append({
            "author": comment.get('author', {}).get('displayName'),
            "body": body_text,
            "created": comment.get('created'),
            "updated": comment.get('updated'),
        })

    return web.json_response({
        "key": issue_key,
        "assignee": assignee,
        "status": status_field.get('name') if status_field else None,
        "comments": comments,
    })

@routes.post("/api/jira/issue/{issue_key}/comment")
async def add_jira_issue_comment(request):
    user = await get_proxy_user(request)
    session = await get_user_session(request, user)
    if not session.get('admin'):
        raise web.HTTPForbidden(reason="Admin access required")
    user_email = request.headers.get('X-Forwarded-Email', user.get('metadata', {}).get('name', 'unknown'))

    if not jira_configured():
        raise web.HTTPServiceUnavailable(reason="Jira integration is not configured")

    issue_key = request.match_info.get('issue_key')
    if not re.match(r'^[A-Z][A-Z0-9]+-\d+$', issue_key):
        raise web.HTTPBadRequest(reason="Invalid Jira issue key format")

    body = await request.json()
    comment_text = body.get('comment', '').strip()
    if not comment_text:
        raise web.HTTPBadRequest(reason="Comment text is required")

    jira_body = {
        "body": {
            "type": "doc",
            "version": 1,
            "content": [
                {
                    "type": "paragraph",
                    "content": [{"type": "text", "text": f"[{user_email}] {comment_text}"}],
                }
            ],
        }
    }

    async with aiohttp.ClientSession() as http_session:
        headers = await jira_auth_headers(http_session)
        async with http_session.post(
            jira_api_url(f"/rest/api/3/issue/{issue_key}/comment"),
            headers=headers,
            data=json.dumps(jira_body),
        ) as resp:
            if resp.status not in (200, 201):
                error_body = await resp.text()
                logging.error(f"Jira API error posting comment ({resp.status}): {error_body}")
                raise web.HTTPBadGateway(reason=f"Failed to post Jira comment: {resp.status}")
            result = await resp.json()

    audit_log('jira_comment_added', user=user_email, details={'ticket': issue_key})
    return web.json_response({"ok": True, "id": result.get('id')})

@routes.put("/api/jira/issue/{issue_key}/labels")
async def update_jira_issue_labels(request):
    user = await get_proxy_user(request)
    session = await get_user_session(request, user)
    if not session.get('admin'):
        raise web.HTTPForbidden(reason="Admin access required")

    if not jira_configured():
        raise web.HTTPServiceUnavailable(reason="Jira integration is not configured")

    issue_key = request.match_info.get('issue_key')
    if not re.match(r'^[A-Z][A-Z0-9]+-\d+$', issue_key):
        raise web.HTTPBadRequest(reason="Invalid Jira issue key format")

    body = await request.json()
    add_labels = body.get('add', [])
    remove_labels = body.get('remove', [])
    if not isinstance(add_labels, list) or not isinstance(remove_labels, list):
        raise web.HTTPBadRequest(reason="add and remove must be lists of strings")

    update_ops = []
    for label in add_labels:
        update_ops.append({"add": label})
    for label in remove_labels:
        update_ops.append({"remove": label})

    if not update_ops:
        return web.json_response({"ok": True})

    async with aiohttp.ClientSession() as http_session:
        headers = await jira_auth_headers(http_session)
        async with http_session.put(
            jira_api_url(f"/rest/api/3/issue/{issue_key}"),
            headers=headers,
            data=json.dumps({"update": {"labels": update_ops}}),
        ) as resp:
            if resp.status not in (200, 204):
                error_body = await resp.text()
                logging.error(f"Jira API error updating labels ({resp.status}): {error_body}")
                raise web.HTTPBadGateway(reason=f"Failed to update Jira labels: {resp.status}")

    audit_log('jira_labels_updated', user=user['metadata']['name'], details={'ticket': issue_key, 'add': add_labels, 'remove': remove_labels})
    return web.json_response({"ok": True})


confluence_page_id = os.environ.get('CONFLUENCE_WHATS_NEW_PAGE_ID', '479821972')
if not confluence_page_id.isdigit():
    raise ValueError("CONFLUENCE_WHATS_NEW_PAGE_ID must be a numeric Confluence page id")

def confluence_page_content(data):
    return {
        "id": data.get("id", ""),
        "title": data.get("title", ""),
        "body": data.get("body", {}).get("view", {}).get("value", ""),
        "version": data.get("version", {}).get("number"),
        "lastUpdated": data.get("version", {}).get("when"),
        "createdAt": data.get("history", {}).get("createdDate"),
    }


@routes.get("/api/whats-new")
async def get_whats_new(request):
    await get_proxy_user(request)

    if not jira_configured():
        raise web.HTTPServiceUnavailable(reason="Confluence integration is not configured")

    async with aiohttp.ClientSession() as http_session:
        headers = await jira_auth_headers(http_session)

        # The v1 content endpoints are removed for OAuth (2LO) apps and the v2
        # page endpoints need read:page:confluence, so fetch the page and its
        # children through CQL search, which works with read:content-details.
        async def search(cql):
            results = []
            params = {"cql": cql, "expand": "body.view,version,history", "limit": "100"}
            seen_cursors = set()
            while True:
                async with http_session.get(
                    confluence_api_url("/wiki/rest/api/content/search"), headers=headers, params=params,
                ) as resp:
                    if resp.status != 200:
                        logging.error("Confluence API error (%s)", resp.status)
                        raise web.HTTPBadGateway(reason=f"Failed to fetch What's New content: {resp.status}")
                    data = await resp.json()
                results.extend(data.get("results", []))
                next_link = data.get("_links", {}).get("next")
                if not next_link:
                    return results
                # Only reuse the cursor, never send credentials to a returned URL.
                cursor = parse_qs(urlparse(next_link).query).get("cursor", [None])[0]
                if not cursor or cursor in seen_cursors:
                    raise web.HTTPBadGateway(reason="Invalid Confluence pagination")
                seen_cursors.add(cursor)
                params = {**params, "cursor": cursor}

        pages = await search(f"id={confluence_page_id}")
        if not pages:
            raise web.HTTPNotFound(reason="What's New page not found")
        content = confluence_page_content(pages[0])
        content["children"] = [
            confluence_page_content(child)
            for child in await search(f"parent={confluence_page_id} and type=page")
        ]

    def creation_timestamp(page):
        try:
            return datetime.fromisoformat(page.get("createdAt") or "").timestamp()
        except (ValueError, TypeError):
            return float("-inf")

    content["children"].sort(key=creation_timestamp, reverse=True)
    return web.json_response(content)


@routes.get("/api/usage-cost/request/{request_id}")
async def usage_cost_request(request):
    await get_proxy_user(request)
    request_id = request.match_info.get('request_id')
    headers = {
        "Authorization": f"Bearer {reporting_api_authorization_token}"
    }
    return await api_proxy(
        headers=headers,
        method="GET",
        url=f"{reporting_api}/usage-cost/request/{quote(request_id, safe='')}",
    )

@routes.get("/api/usage-cost/workshop/{workshop_id}")
async def usage_cost_workshop(request):
    await get_proxy_user(request)
    workshop_id = request.match_info.get('workshop_id')
    headers = {
        "Authorization": f"Bearer {reporting_api_authorization_token}"
    }
    return await api_proxy(
        headers=headers,
        method="GET",
        url=f"{reporting_api}/usage-cost/workshop/{quote(workshop_id, safe='')}",
    )

@routes.get("/api/users/activity")
async def user_activity(request):
    user = await get_proxy_user(request)
    session = await get_user_session(request, user)
    email = user['metadata']['name']
    impersonate_user = request.headers.get('Impersonate-User')
    if impersonate_user and session.get('admin'):
        email = impersonate_user

    queryString = f"?{urlencode(dict(request.query))}" if request.query else ""

    headers = {
        "Authorization": f"Bearer {reporting_api_authorization_token}"
    }
    return await api_proxy(
        headers=headers,
        method="GET",
        url=f"{reporting_api}/users/activity/{quote(email, safe='')}{queryString}",
    )

@routes.get("/api/event/{multi_workshop_id}")
async def public_multiworkshop_get(request):
    """
    Publicly accessible endpoint to get basic multiworkshop information.
    Looks up the MultiWorkshop by its multi-workshop-id label, mirroring
    how workshops are found by workshop-id.
    """
    multi_workshop_id = request.match_info.get('multi_workshop_id')

    try:
        multiworkshop_list = await custom_objects_api.list_cluster_custom_object(
            group='babylon.gpte.redhat.com',
            version='v1',
            plural='multiworkshops',
            label_selector=f"babylon.gpte.redhat.com/multi-workshop-id={multi_workshop_id}",
        )
        if not multiworkshop_list.get('items'):
            return web.json_response({'error': 'MultiWorkshop not found'}, status=404)
        multiworkshop = multiworkshop_list['items'][0]

        # Enrich each catalog asset with availableSeats from its resource status
        assets = multiworkshop.get('spec', {}).get('assets', [])
        for asset in assets:
            asset_type = asset.get('type', 'Workshop')
            workshop_name = asset.get('name')
            workshop_namespace = asset.get('namespace')

            if asset_type == 'external':
                asset_url = asset.get('url', '')
                parsed = urlparse(asset_url)
                if parsed.path and parsed.path.strip('/').split('/')[0] == 'lab-event':
                    catalog_item_name = parsed.path.rstrip('/').split('/')[-1]
                    try:
                        handles_resp = await custom_objects_api.list_namespaced_custom_object(
                            group='poolboy.gpte.redhat.com',
                            version='v1',
                            namespace='poolboy',
                            plural='resourcehandles',
                            label_selector=f"poolboy.gpte.redhat.com/resource-pool-name={catalog_item_name}",
                        )
                        available = sum(
                            1 for h in handles_resp.get('items', [])
                            if not h.get('spec', {}).get('resourceClaim')
                            and h.get('status', {}).get('healthy')
                            and h.get('status', {}).get('ready')
                        )
                        asset['availableSeats'] = available
                    except Exception as e:
                        logging.error(f"Error getting available seats: {e}")
                    
                    catalog_item_namespace = "babylon-catalog-prod"
                    try:
                        catalog_item = await custom_objects_api.get_namespaced_custom_object(
                            group='babylon.gpte.redhat.com',
                            version='v1',
                            namespace=catalog_item_namespace,
                            plural='catalogitems',
                            name=catalog_item_name
                        )
                        catalog_item_labels = catalog_item.get('metadata', {}).get('labels', {})
                        platform = catalog_item_labels.get('babylon.gpte.redhat.com/Platform')
                        if platform:
                            asset['platform'] = platform
                    except Exception as e:
                        logging.error(f"Error fetching catalogItem {catalog_item_namespace}/{catalog_item_name}: {e}")
                continue

            elif not workshop_name or not workshop_namespace:
                continue
            try:
                is_self_paced_lab = asset_type == 'SelfPacedLab'
                workshop = await custom_objects_api.get_namespaced_custom_object(
                    group='babylon.gpte.redhat.com',
                    version='v1',
                    namespace=workshop_namespace,
                    plural='selfpacedlabs' if is_self_paced_lab else 'workshops',
                    name=workshop_name
                )
                status = workshop.get('status', {})
                available = (
                    status.get('poolCount', {}).get('ready')
                    if is_self_paced_lab else status.get('userCount', {}).get('available')
                )
                if available is not None:
                    asset['availableSeats'] = available

                catalog_item_name = workshop.get('metadata', {}).get('labels', {}).get('babylon.gpte.redhat.com/catalogItemName')
                catalog_item_namespace = workshop.get('metadata', {}).get('labels', {}).get('babylon.gpte.redhat.com/catalogItemNamespace')
                if catalog_item_name and catalog_item_namespace:
                    try:
                        catalog_item = await custom_objects_api.get_namespaced_custom_object(
                            group='babylon.gpte.redhat.com',
                            version='v1',
                            namespace=catalog_item_namespace,
                            plural='catalogitems',
                            name=catalog_item_name
                        )
                        catalog_item_labels = catalog_item.get('metadata', {}).get('labels', {})
                        platform = catalog_item_labels.get('babylon.gpte.redhat.com/Platform')
                        if platform:
                            asset['platform'] = platform
                    except Exception as e:
                        logging.error(f"Error fetching catalogItem {catalog_item_namespace}/{catalog_item_name}: {e}")
            except Exception as e:
                logging.error(f"Error getting available seats: {e}")
                pass
        return web.json_response(multiworkshop)

    except Exception as e:
        logging.error(f"Error fetching multiworkshop {multi_workshop_id}: {str(e)}")
        return web.json_response({'error': 'Internal server error'}, status=500)

@routes.get("/api/workshop/{workshop_id}")
async def workshop_get(request):
    """
    Fetch workshop for a workshop attendee in order to present overview.
    """
    workshop_id = request.match_info.get('workshop_id')
    workshop_list = await custom_objects_api.list_cluster_custom_object(
        group='babylon.gpte.redhat.com',
        label_selector=f"babylon.gpte.redhat.com/workshop-id={workshop_id}",
        plural='workshops',
        version='v1',
    )
    if not workshop_list.get('items'):
        raise web.HTTPNotFound()
    workshop = workshop_list['items'][0]
    ret = {
        "accessPasswordRequired": True if workshop['spec'].get('accessPassword') else False,
        "description": workshop['spec'].get('description'),
        "displayName": workshop['spec'].get('displayName'),
        "name": workshop['metadata']['name'],
        "namespace": workshop['metadata']['namespace'],
        "template": workshop['metadata'].get('annotations', {}).get('demo.redhat.com/user-message-template')
            or workshop['metadata'].get('annotations', {}).get('demo.redhat.com/info-message-template')
    }
    return web.json_response(ret)

@routes.post("/api/workshop/{workshop_id}")
@routes.put("/api/workshop/{workshop_id}")
async def workshop_post(request):
    """
    Access workshop as an attendee with login information.
    """
    workshop_id = request.match_info.get('workshop_id')
    if not request.can_read_body:
        raise web.HTTPBadRequest()

    data = await request.json()
    if not data:
        raise web.HTTPBadRequest()

    access_password = data.get('accessPassword')
    email = data.get('email')
    if not email:
        raise web.HTTPBadRequest()

    workshop_list = await custom_objects_api.list_cluster_custom_object(
        'babylon.gpte.redhat.com', 'v1', 'workshops',
        label_selector=f"babylon.gpte.redhat.com/workshop-id={workshop_id}"
    )
    if not workshop_list.get('items'):
        raise web.HTTPConflict()

    workshop = workshop_list['items'][0]
    workshop_access_password = workshop['spec'].get('accessPassword')
    workshop_name = workshop['metadata']['name']
    workshop_namespace = workshop['metadata']['namespace']
    workshop_open_registration = workshop['spec'].get('openRegistration', True)

    if access_password:
        if access_password != workshop_access_password:
            raise web.HTTPForbidden()
    elif workshop_access_password:
        raise web.HTTPBadRequest()

    workshop_user_assignments = await custom_objects_api.list_namespaced_custom_object(
        group='babylon.gpte.redhat.com',
        label_selector=f"babylon.gpte.redhat.com/workshop={workshop_name}",
        namespace=workshop_namespace,
        plural='workshopuserassignments',
        version='v1',
    )

    if not workshop_user_assignments.get('items'):
        raise web.HTTPNotFound()

    ret = {
        "accessPasswordRequired": True if workshop_access_password else False,
        "labUserInterfaceRedirect": workshop['spec'].get('labUserInterface', {}).get('redirect'),
        "description": workshop['spec'].get('description'),
        "displayName": workshop['spec'].get('displayName'),
        "name": workshop_name,
        "namespace": workshop_namespace,
        "template": workshop['metadata'].get('annotations', {}).get('demo.redhat.com/user-message-template')
            or workshop['metadata'].get('annotations', {}).get('demo.redhat.com/info-message-template')
    }

    for user_assignment in workshop_user_assignments.get('items', []):
        if email == user_assignment['spec'].get('assignment', {}).get('email'):
            ret['assignment'] = user_assignment['spec']
            return web.json_response(ret)

    if not workshop_open_registration:
        raise web.HTTPConflict()

    for user_assignment in workshop_user_assignments.get('items', []):
        if not 'assignment' in user_assignment['spec']:
            try:
                user_assignment['spec']['assignment'] = {
                    "email": email,
                    "assignedAt": datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'),
                }
                await custom_objects_api.replace_namespaced_custom_object(
                    body=user_assignment,
                    group='babylon.gpte.redhat.com',
                    name=user_assignment['metadata']['name'],
                    namespace=user_assignment['metadata']['namespace'],
                    plural='workshopuserassignments',
                    version='v1',
                )
                ret['assignment'] = user_assignment['spec']
                return web.json_response(ret)
            except kubernetes_asyncio.client.exceptions.ApiException as exception:
                if exception.status != 409:
                    raise

    raise web.HTTPConflict()


@routes.get("/api/selfpacedlab/{selfpacedlab_id}")
async def selfpacedlab_get(request):
    """
    Fetch self-paced lab for an attendee in order to present overview.
    """
    selfpacedlab_id = request.match_info.get('selfpacedlab_id')
    selfpacedlab_list = await custom_objects_api.list_cluster_custom_object(
        group='babylon.gpte.redhat.com',
        label_selector=f"babylon.gpte.redhat.com/selfpacedlab-id={selfpacedlab_id}",
        plural='selfpacedlabs',
        version='v1',
    )
    if not selfpacedlab_list.get('items'):
        raise web.HTTPNotFound()
    selfpacedlab = selfpacedlab_list['items'][0]
    ret = {
        "accessPasswordRequired": True if selfpacedlab['spec'].get('accessPassword') else False,
        "description": selfpacedlab['spec'].get('description'),
        "displayName": selfpacedlab['spec'].get('displayName'),
        "name": selfpacedlab['metadata']['name'],
        "namespace": selfpacedlab['metadata']['namespace'],
        "template": selfpacedlab['metadata'].get('annotations', {}).get('demo.redhat.com/user-message-template')
            or selfpacedlab['metadata'].get('annotations', {}).get('demo.redhat.com/info-message-template')
    }
    return web.json_response(ret)


@routes.post("/api/selfpacedlab/{selfpacedlab_id}")
@routes.put("/api/selfpacedlab/{selfpacedlab_id}")
async def selfpacedlab_post(request):
    """
    Access self-paced lab as an attendee with login information.
    """
    selfpacedlab_id = request.match_info.get('selfpacedlab_id')
    if not request.can_read_body:
        raise web.HTTPBadRequest()

    data = await request.json()
    if not data:
        raise web.HTTPBadRequest()

    access_password = data.get('accessPassword')
    email = data.get('email')
    if not email:
        raise web.HTTPBadRequest()

    selfpacedlab_list = await custom_objects_api.list_cluster_custom_object(
        'babylon.gpte.redhat.com', 'v1', 'selfpacedlabs',
        label_selector=f"babylon.gpte.redhat.com/selfpacedlab-id={selfpacedlab_id}"
    )
    if not selfpacedlab_list.get('items'):
        raise web.HTTPConflict()

    selfpacedlab = selfpacedlab_list['items'][0]
    selfpacedlab_access_password = selfpacedlab['spec'].get('accessPassword')
    selfpacedlab_name = selfpacedlab['metadata']['name']
    selfpacedlab_namespace = selfpacedlab['metadata']['namespace']
    selfpacedlab_open_registration = selfpacedlab['spec'].get('openRegistration', True)

    if access_password:
        if access_password != selfpacedlab_access_password:
            raise web.HTTPForbidden()
    elif selfpacedlab_access_password:
        raise web.HTTPBadRequest()

    selfpacedlab_user_assignments = await custom_objects_api.list_namespaced_custom_object(
        group='babylon.gpte.redhat.com',
        label_selector=f"babylon.gpte.redhat.com/selfpacedlab={selfpacedlab_name}",
        namespace=selfpacedlab_namespace,
        plural='selfpacedlabuserassignments',
        version='v1',
    )

    if not selfpacedlab_user_assignments.get('items'):
        raise web.HTTPNotFound()

    ret = {
        "accessPasswordRequired": True if selfpacedlab_access_password else False,
        "labUserInterfaceRedirect": selfpacedlab['spec'].get('labUserInterface', {}).get('redirect', True),
        "description": selfpacedlab['spec'].get('description'),
        "displayName": selfpacedlab['spec'].get('displayName'),
        "name": selfpacedlab_name,
        "namespace": selfpacedlab_namespace,
        "template": selfpacedlab['metadata'].get('annotations', {}).get('demo.redhat.com/user-message-template')
            or selfpacedlab['metadata'].get('annotations', {}).get('demo.redhat.com/info-message-template')
    }

    for user_assignment in selfpacedlab_user_assignments.get('items', []):
        if email == user_assignment['spec'].get('assignment', {}).get('email'):
            ret['assignment'] = user_assignment['spec']
            return web.json_response(ret)

    if not selfpacedlab_open_registration:
        raise web.HTTPConflict()

    for user_assignment in selfpacedlab_user_assignments.get('items', []):
        if not 'assignment' in user_assignment['spec']:
            try:
                user_assignment['spec']['assignment'] = {"email": email}
                await custom_objects_api.replace_namespaced_custom_object(
                    body=user_assignment,
                    group='babylon.gpte.redhat.com',
                    name=user_assignment['metadata']['name'],
                    namespace=user_assignment['metadata']['namespace'],
                    plural='selfpacedlabuserassignments',
                    version='v1',
                )
                ret['assignment'] = user_assignment['spec']
                return web.json_response(ret)
            except kubernetes_asyncio.client.exceptions.ApiException as exception:
                if exception.status != 409:
                    raise

    raise web.HTTPConflict()



async def get_system_status_from_configmap(strict=False):
    """
    Read system status from the ConfigMap.
    Returns default values if ConfigMap doesn't exist or on error.
    """
    default_status = {
        'workshops_ordering_blocked': False,
        'workshops_ordering_blocked_message': '',
        'services_ordering_blocked': False,
        'services_ordering_blocked_message': '',
        'wg_blocked_dates': [],
        'last_updated_by': '',
        'last_updated_at': '',
    }
    try:
        configmap = await core_v1_api.read_namespaced_config_map(
            name=system_status_configmap_name,
            namespace=babylon_namespace
        )
        data = configmap.data or {}
        try:
            wg_blocked_dates = json.loads(data.get('wg_blocked_dates', '[]'))
        except (json.JSONDecodeError, TypeError):
            wg_blocked_dates = []
        return {
            'workshops_ordering_blocked': data.get('workshops_ordering_blocked', 'false').lower() == 'true',
            'workshops_ordering_blocked_message': data.get('workshops_ordering_blocked_message', ''),
            'services_ordering_blocked': data.get('services_ordering_blocked', 'false').lower() == 'true',
            'services_ordering_blocked_message': data.get('services_ordering_blocked_message', ''),
            'wg_blocked_dates': wg_blocked_dates,
            'last_updated_by': data.get('last_updated_by', ''),
            'last_updated_at': data.get('last_updated_at', ''),
        }
    except kubernetes_asyncio.client.exceptions.ApiException as e:
        if e.status == 404:
            logging.warning(f"System status ConfigMap '{system_status_configmap_name}' not found in namespace '{babylon_namespace}'")
        else:
            logging.error(f"Error reading system status ConfigMap: {e}")
            if strict:
                raise
        return default_status
    except Exception as e:
        logging.error(f"Unexpected error reading system status ConfigMap: {e}")
        if strict:
            raise
        return default_status


async def get_catalog_item_for_order_policy(namespace, name):
    try:
        return await custom_objects_api.get_namespaced_custom_object(
            group='babylon.gpte.redhat.com',
            version='v1',
            namespace=namespace,
            plural='catalogitems',
            name=name,
        )
    except kubernetes_asyncio.client.exceptions.ApiException as exception:
        if exception.status == 404:
            return None
        raise


async def get_resource_claim_for_order_policy(namespace, name):
    try:
        return await custom_objects_api.get_namespaced_custom_object(
            group='poolboy.gpte.redhat.com',
            version='v1',
            namespace=namespace,
            plural='resourceclaims',
            name=name,
        )
    except kubernetes_asyncio.client.exceptions.ApiException as exception:
        if exception.status == 404:
            return None
        raise


@routes.get("/api/system/status")
async def get_system_status(request):
    """
    Get current system status including workshop/service ordering blocks.
    This endpoint is publicly accessible (no auth required) so the UI can check status.
    """
    status = await get_system_status_from_configmap()
    return web.json_response(status)


@routes.patch("/api/system/status")
async def update_system_status(request):
    """
    Update system status (admin only).
    Allows admins to block/unblock workshop and service ordering.

    Request body example:
    {
        "workshops_ordering_blocked": true,
        "workshops_ordering_blocked_message": "Workshop ordering is temporarily disabled due to capacity issues.",
        "services_ordering_blocked": false,
        "services_ordering_blocked_message": ""
    }
    """
    user = await get_proxy_user(request)
    session = await get_user_session(request, user)

    if not session.get('admin'):
        raise web.HTTPForbidden(reason="Admin access required to update system status")

    if not request.can_read_body:
        raise web.HTTPBadRequest(reason="Request body required")

    try:
        data = await request.json()
    except json.JSONDecodeError:
        raise web.HTTPBadRequest(reason="Invalid JSON in request body")

    # Validate request data
    allowed_fields = {
        'workshops_ordering_blocked',
        'workshops_ordering_blocked_message',
        'services_ordering_blocked',
        'services_ordering_blocked_message',
        'wg_blocked_dates',
    }

    for key in data.keys():
        if key not in allowed_fields:
            raise web.HTTPBadRequest(reason=f"Unknown field: {key}")

    try:
        # Read current ConfigMap
        try:
            configmap = await core_v1_api.read_namespaced_config_map(
                name=system_status_configmap_name,
                namespace=babylon_namespace
            )
            current_data = configmap.data or {}
        except kubernetes_asyncio.client.exceptions.ApiException as e:
            if e.status == 404:
                # ConfigMap doesn't exist, create it
                configmap = kubernetes_asyncio.client.V1ConfigMap(
                    metadata=kubernetes_asyncio.client.V1ObjectMeta(
                        name=system_status_configmap_name,
                        namespace=babylon_namespace
                    ),
                    data={}
                )
                current_data = {}
            else:
                raise

        # Update with new values
        for key, value in data.items():
            if key == 'wg_blocked_dates':
                if not isinstance(value, list):
                    raise web.HTTPBadRequest(reason="wg_blocked_dates must be a list")
                for entry in value:
                    if not isinstance(entry, dict) or 'startDate' not in entry or 'endDate' not in entry:
                        raise web.HTTPBadRequest(reason="Each blocked date entry must have startDate and endDate")
                    if entry['endDate'] < entry['startDate']:
                        raise web.HTTPBadRequest(reason="endDate must be on or after startDate")
                current_data[key] = json.dumps(value)
            elif key.endswith('_blocked'):
                current_data[key] = 'true' if value else 'false'
            else:
                current_data[key] = str(value) if value is not None else ''

        # Record who made the change and when
        current_data['last_updated_by'] = user['metadata']['name']
        current_data['last_updated_at'] = datetime.now(timezone.utc).isoformat()

        configmap.data = current_data

        # Save ConfigMap
        try:
            await core_v1_api.replace_namespaced_config_map(
                name=system_status_configmap_name,
                namespace=babylon_namespace,
                body=configmap
            )
        except kubernetes_asyncio.client.exceptions.ApiException as e:
            if e.status == 404:
                await core_v1_api.create_namespaced_config_map(
                    namespace=babylon_namespace,
                    body=configmap
                )
            else:
                raise

        audit_log('system_status_updated', user=user['metadata']['name'], details=data)

        # Return updated status
        return web.json_response(await get_system_status_from_configmap())

    except kubernetes_asyncio.client.exceptions.ApiException as e:
        logging.error(f"Error updating system status ConfigMap: {e}")
        raise web.HTTPInternalServerError(reason="Failed to update system status")
    except Exception as e:
        logging.error(f"Unexpected error updating system status: {e}")
        raise web.HTTPInternalServerError(reason="Failed to update system status")

def catalog_item_order_service(session):
    async def check_order_access(group, plural, namespace):
        api_client = proxy_api_client(session)
        try:
            for verb in ORDER_ACCESS_VERBS:
                if await check_api_access(api_client, group, plural, verb, namespace):
                    return True
            return False
        finally:
            await api_client.close()

    return CatalogItemOrderService(
        kube=KubeOrderClient(
            app_api_client,
            babylon_namespace=babylon_namespace,
            system_status_configmap=system_status_configmap_name,
        ),
        get_system_status=lambda: get_system_status_from_configmap(strict=True),
        check_order_access=check_order_access,
    )


def catalog_item_order_requester_email(user):
    """Requester email for manager lookup (GPTEINFRA-18189).

    Taken from the OpenShift user name when it is an address. Request headers
    are not used: a client-supplied X-Forwarded-Email can pass through the
    proxy when the identity provider supplies no email."""
    name = user['metadata']['name']
    return name if '@' in name else None


def catalog_item_order_error(code, message, status):
    return web.json_response({'error': code, 'message': message}, status=status)


async def handle_catalog_item_order_request(request, operation, audit_event=None):
    """Authenticate, then run operation(service, session, user).

    Identity is derived from the session; admin impersonation headers are
    rejected because orders record the authenticated requester."""
    user = await get_proxy_user(request)
    session = await get_user_session(request, user)
    if request.headers.get('Impersonate-User'):
        return catalog_item_order_error(
            'impersonation_not_supported', 'Orders cannot be submitted while impersonating', 400
        )
    namespace = request.match_info.get('namespace')
    name = request.match_info.get('name')
    try:
        status, data = await operation(catalog_item_order_service(session), session, user)
    except OrderApiError as exception:
        if audit_event:
            audit_log(
                f"{audit_event}_denied", user=session['user'], status=exception.status,
                resource_type='CatalogItemOrder', resource_name=name, namespace=namespace,
                details={'policy_code': exception.code},
            )
        return catalog_item_order_error(exception.code, exception.message, exception.status)
    except (KubeError, kubernetes_asyncio.client.exceptions.ApiException, aiohttp.ClientError, asyncio.TimeoutError) as exception:
        logging.exception("CatalogItemOrder request failed")
        return catalog_item_order_error('order_backend_unavailable', 'Unable to process order', 503)
    if audit_event:
        audit_log(
            audit_event, user=session['user'], status=status, resource_type='CatalogItemOrder',
            resource_name=data.get('name') if isinstance(data, dict) else name,
            namespace=data.get('namespace') if isinstance(data, dict) else namespace,
            details={'phase': data.get('phase')} if isinstance(data, dict) else None,
        )
    return web.json_response(data, status=status)


# Reporting API results shared by approval list requests in this worker.
approval_list_lookup_cache = {}


def catalog_item_order_approval_service():
    return ApprovalService(
        kube=KubeOrderClient(
            app_api_client,
            babylon_namespace=babylon_namespace,
            system_status_configmap=system_status_configmap_name,
        ),
        manager_lookup=ReportingApiClient(reporting_api, reporting_api_authorization_token),
        list_lookup_cache=approval_list_lookup_cache,
    )


def catalog_item_order_cross_site_problem(request):
    """Decisions require a JSON body and, when the browser sends one, a
    same-origin Origin header. Session tokens travel in a request header, so
    plain cross-site form posts are already unauthenticated; these checks
    make the requirement explicit."""
    if request.content_type != 'application/json':
        return catalog_item_order_error('unsupported_media_type', 'Use Content-Type: application/json', 415)
    origin = request.headers.get('Origin')
    if origin:
        forwarded_host = request.headers.get('X-Forwarded-Host') or request.host
        if urlparse(origin).netloc != forwarded_host:
            return catalog_item_order_error('cross_site_request', 'Cross-site requests are not allowed', 403)
    return None


async def handle_catalog_item_order_approval_request(request, operation, audit_event=None):
    user = await get_proxy_user(request)
    session = await get_user_session(request, user)
    if request.headers.get('Impersonate-User'):
        return catalog_item_order_error(
            'impersonation_not_supported', 'Approvals cannot be reviewed while impersonating', 400
        )
    uid = request.match_info.get('uid')
    try:
        status, data = await operation(catalog_item_order_approval_service(), session, user['metadata']['name'])
    except ApprovalApiError as exception:
        if audit_event:
            audit_log(
                f"{audit_event}_denied", user=session['user'], status=exception.status,
                resource_type='CatalogItemOrder', resource_name=uid,
                details={'policy_code': exception.code},
            )
        return catalog_item_order_error(exception.code, exception.message, exception.status)
    except (KubeError, kubernetes_asyncio.client.exceptions.ApiException, aiohttp.ClientError, asyncio.TimeoutError):
        logging.exception("CatalogItemOrder approval request failed")
        return catalog_item_order_error('order_backend_unavailable', 'Unable to process approval', 503)
    if audit_event:
        audit_log(
            audit_event, user=session['user'], status=status, resource_type='CatalogItemOrder',
            resource_name=data.get('orderId'),
            details={
                'uid': uid,
                'outcome': ((data.get('approval') or {}).get('decision') or {}).get('outcome'),
                'authority': (data.get('authority') or {}).get('basis'),
            },
        )
    return web.json_response(data, status=status)


@routes.get("/api/catalog-item-order-approvals")
async def catalog_item_order_approval_list(request):
    try:
        limit = int(request.query['limit']) if 'limit' in request.query else None
    except ValueError:
        return catalog_item_order_error('invalid_limit', 'limit must be an integer', 400)

    async def operation(service, session, user_name):
        return 200, await service.list(
            session=session, user_name=user_name, limit=limit,
            continue_token=request.query.get('continue'), state=request.query.get('state'),
        )
    return await handle_catalog_item_order_approval_request(request, operation)


@routes.get("/api/catalog-item-order-approvals/{uid}")
async def catalog_item_order_approval_review(request):
    """Review summary. Never records a decision, so email links and link
    scanners cannot approve or deny."""
    async def operation(service, session, user_name):
        return 200, await service.review(request.match_info['uid'], session=session, user_name=user_name)
    return await handle_catalog_item_order_approval_request(request, operation)


async def catalog_item_order_decision(request, outcome):
    problem = catalog_item_order_cross_site_problem(request)
    if problem:
        return problem
    try:
        body = await request.json()
    except (json.JSONDecodeError, UnicodeDecodeError):
        return catalog_item_order_error('invalid_json', 'Invalid JSON request body', 400)
    if body is None:
        body = {}
    if not isinstance(body, dict) or set(body) - {'comment'}:
        return catalog_item_order_error('invalid_request', 'Body may only contain "comment"', 400)

    async def operation(service, session, user_name):
        return await service.decide(
            request.match_info['uid'], outcome, session=session, user_name=user_name,
            comment=body.get('comment'),
        )
    return await handle_catalog_item_order_approval_request(
        request, operation, f"catalog_item_order_{outcome.lower()}",
    )


@routes.post("/api/catalog-item-order-approvals/{uid}/approve")
async def catalog_item_order_approve(request):
    return await catalog_item_order_decision(request, 'Approved')


@routes.post("/api/catalog-item-order-approvals/{uid}/deny")
async def catalog_item_order_deny(request):
    return await catalog_item_order_decision(request, 'Denied')


@routes.post("/api/catalog-item-orders")
async def catalog_item_order_submit(request):
    try:
        body = await request.json()
    except (json.JSONDecodeError, UnicodeDecodeError):
        return catalog_item_order_error('invalid_json', 'Invalid JSON request body', 400)

    async def operation(service, session, user):
        return await service.submit(
            body, session=session, user_uid=user['metadata']['uid'],
            email=catalog_item_order_requester_email(user),
        )
    return await handle_catalog_item_order_request(request, operation, 'catalog_item_order_submitted')


@routes.get("/api/catalog-item-orders")
async def catalog_item_order_list(request):
    async def operation(service, session, user):
        items = await service.list(
            session=session, user_uid=user['metadata']['uid'], namespace=request.query.get('namespace'),
        )
        return 200, {'items': items}
    return await handle_catalog_item_order_request(request, operation)


@routes.get("/api/catalog-item-orders/{namespace}/{name}")
async def catalog_item_order_get(request):
    async def operation(service, session, user):
        return 200, await service.get(
            request.match_info['namespace'], request.match_info['name'],
            session=session, user_uid=user['metadata']['uid'],
        )
    return await handle_catalog_item_order_request(request, operation)


@routes.post("/api/catalog-item-orders/{namespace}/{name}/cancel")
async def catalog_item_order_cancel(request):
    async def operation(service, session, user):
        return 200, await service.cancel(
            request.match_info['namespace'], request.match_info['name'],
            session=session, user_uid=user['metadata']['uid'],
        )
    return await handle_catalog_item_order_request(request, operation, 'catalog_item_order_cancelled')

@routes.get("/apis/{api_group:babylon\\.gpte\\.redhat\\.com}/v1/namespaces/{namespace}/{plural:workshops|workshopprovisions|workshopuserassignments|selfpacedlabs|selfpacedlabprovisionitems|selfpacedlabuserassignments}")
@routes.get("/apis/{api_group:poolboy\\.gpte\\.redhat\\.com}/v1/namespaces/{namespace}/{plural:resourceclaims}")
async def openshift_api_list_by_get_rbac(request):
    """List items with special handling so that users can list items in a
    namespace if they can perform a 'get' call on the item."""
    api_group = request.match_info.get('api_group')
    namespace = request.match_info.get('namespace')
    plural = request.match_info.get('plural')

    user = await get_proxy_user(request)
    session = await get_user_session(request, user)
    api_client = proxy_api_client(session)

    try:
        await set_impersonation_for_request(api_client, session, request)
        ret = await openshift_api_proxy(request, api_client)
        if ret.status != 403:
            return ret

        header_params = {}
        if request.headers.get('Accept'):
            header_params['Accept'] = request.headers['Accept']
        if request.content_type and request.can_read_body:
            header_params['Content-Type'] = request.content_type

        response = await app_api_client.call_api(
            request.path,
            request.method,
            auth_settings = ['BearerToken'],
            body = await request.json() if request.can_read_body else None,
            header_params = header_params,
            query_params = [(k, v) for k, v in request.query.items()] if request.query else None,
            _preload_content = False,
        )
        data = json.loads(await response.read())

        # Filter list result by only items for which get is allowed
        filtered_items = []
        for item in data.get('items', []):
            if await check_api_access(
                api_client, api_group, plural, 'get', namespace, item['metadata']['name']
            ):
                # Strip out metadata.managedFields
                item['metadata'].pop('managedFields', None)
                filtered_items.append(item)
        data['items'] = filtered_items

        headers={
            key: val for key, val in response.headers.items()
            if key.lower() not in ('content-encoding', 'content-length', 'content-type', 'transfer-encoding')
        }

        data = gzip.compress(bytes(json.dumps(data), 'utf-8'), compresslevel=5)
        headers['Content-Encoding'] = 'gzip'
        headers['Content-Type'] = 'application/json'

        return web.Response(
            body=data,
            headers=headers,
            status=response.status,
        )
    except kubernetes_asyncio.client.exceptions.ApiException as exception:
        if exception.body:
            return web.Response(
                body=exception.body,
                headers={"Content-Type": "application/json"},
                status=exception.status,
            )
        return web.Response(
            status=exception.status,
        )
    finally:
        await api_client.close()

@routes.get("/apis/babylon.gpte.redhat.com/v1/namespaces/{namespace}/catalogitems")
@routes.get("/apis/babylon.gpte.redhat.com/v1/namespaces/{namespace}/catalogitems/{name}")
async def openshift_api_proxy_with_cache(request):
    namespace = request.match_info.get('namespace')

    user = await get_proxy_user(request)
    session = await get_user_session(request, user)

    authorization_api_client = proxy_api_client(session)
    try:
        await set_impersonation_for_request(authorization_api_client, session, request)
        name = request.match_info.get('name')
        if name:
            authorized = await check_api_access(
                authorization_api_client,
                'babylon.gpte.redhat.com',
                'catalogitems',
                'get',
                namespace,
                name,
            )
        else:
            authorized = await check_api_access(
                authorization_api_client,
                'babylon.gpte.redhat.com',
                'catalogitems',
                'list',
                namespace,
            )
        if not authorized:
            return web.json_response({
                'apiVersion': 'v1',
                'kind': 'Status',
                'status': 'Failure',
                'reason': 'Forbidden',
                'message': 'Forbidden',
                'code': 403,
            }, status=403)
    finally:
        await authorization_api_client.close()

    impersonate_user = request.headers.get('Impersonate-User')
    catalog_namespaces = session.get('catalogNamespaces', [])
    effective_groups = None
    if impersonate_user and session.get('admin'):
        effective_api_client = proxy_api_client(session)
        try:
            effective_groups = await set_impersonation_for_request(
                effective_api_client, session, request
            )
            catalog_namespaces = await get_catalog_namespaces(effective_api_client)
        finally:
            await effective_api_client.close()
    if not isinstance(catalog_namespaces, list) or not any(
        isinstance(catalog_namespace, dict)
        and catalog_namespace.get('name') == namespace
        for catalog_namespace in catalog_namespaces
    ):
        raise web.HTTPForbidden()

    query_params = [(key, value) for key, value in request.query.items()]
    accept = request.headers.get('Accept')
    cache_key = (request.path_qs, accept)
    response_to_cache = None
    cached_response = get_cached_response(cache_key)
    if cached_response:
        raw_data, _, status, response_headers = cached_response
    else:
        async with response_cache_miss_semaphore:
            cached_response = get_cached_response(cache_key)
            if cached_response:
                raw_data, _, status, response_headers = cached_response
            else:
                header_params = {'Accept': accept} if accept else {}
                try:
                    response = await app_api_client.call_api(
                        request.path,
                        request.method,
                        auth_settings=['BearerToken'],
                        header_params=header_params,
                        query_params=query_params or None,
                        _preload_content=False,
                    )
                except kubernetes_asyncio.client.exceptions.ApiException as exception:
                    if exception.body:
                        return web.Response(
                            body=exception.body,
                            headers={'Content-Type': 'application/json'},
                            status=exception.status,
                        )
                    return web.Response(status=exception.status)
                raw_data = await response.read()
                status = response.status
                response_headers = dict(response.headers)
                response_to_cache = (raw_data, status, response_headers)

    data = json.loads(raw_data)
    if response_to_cache is not None:
        cache_response(cache_key, *response_to_cache)
    if not session.get('admin') or impersonate_user:
        groups = effective_groups
        if not isinstance(groups, list):
            groups = (
                await get_user_groups(impersonate_user)
                if session.get('admin') and impersonate_user
                else session.get('groups', [])
            )
        if not isinstance(groups, list):
            groups = []
        if isinstance(data, dict) and isinstance(data.get('items'), list):
            data['items'] = [
                item for item in data['items']
                if catalog_item_is_visible(item, groups)
            ]
        elif not catalog_item_is_visible(data, groups):
            raise web.HTTPNotFound()

    if isinstance(data, dict):
        metadata = data.get('metadata')
        if isinstance(metadata, dict):
            metadata.pop('managedFields', None)
        for item in data.get('items', []):
            if isinstance(item, dict) and isinstance(item.get('metadata'), dict):
                item['metadata'].pop('managedFields', None)

    headers = {
        key: value for key, value in response_headers.items()
        if key.lower() not in (
            'content-encoding', 'content-length', 'content-type', 'transfer-encoding',
            'etag', 'last-modified',
        )
    }
    headers['Content-Encoding'] = 'gzip'
    headers['Content-Type'] = 'application/json'
    return web.Response(
        body=gzip.compress(bytes(json.dumps(data), 'utf-8'), compresslevel=5),
        headers=headers,
        status=status,
    )

@routes.delete("/{path:apis?/.*}")
@routes.get("/{path:apis?/.*}")
@routes.patch("/{path:apis?/.*}")
@routes.post("/{path:apis?/.*}")
@routes.put("/{path:apis?/.*}")
async def openshift_api_proxy(request, api_client=None):
    user = await get_proxy_user(request)
    session = await get_user_session(request, user)

    # Open api_client if not passed as argument
    opened_api_client = False
    if api_client is None:
        opened_api_client = True
        api_client = proxy_api_client(session)

    try:
        await set_impersonation_for_request(api_client, session, request)

        header_params = {}
        if request.headers.get('Accept'):
            header_params['Accept'] = request.headers['Accept']
        if request.content_type and request.can_read_body:
            header_params['Content-Type'] = request.content_type

        try:
            reject_server_side_apply(
                request.method,
                request.path,
                request.headers.get('Content-Type'),
            )
            reject_direct_catalog_item_order_write(request.method, request.path)
            try:
                request_body = await request.json() if request.can_read_body else None
            except (json.JSONDecodeError, UnicodeDecodeError):
                if classify_order_request(request.method, request.path):
                    raise CatalogOrderPolicyError(
                        400,
                        'invalid_json',
                        'Invalid JSON request body',
                    )
                return kubernetes_status_response(
                    400, 'BadRequest', 'Invalid JSON request body'
                )

            await enforce_catalog_order_policy(
                method=request.method,
                path=request.path,
                body=request_body,
                session=session,
                get_system_status=lambda: get_system_status_from_configmap(strict=True),
                get_catalog_item=get_catalog_item_for_order_policy,
                get_resource_claim=get_resource_claim_for_order_policy,
            )
        except CatalogOrderPolicyError as exception:
            audit_log(
                'catalog_order_denied',
                user=session['user'],
                status=exception.status,
                details={
                    'path': request.path,
                    'policy_code': exception.code,
                },
            )
            reason = {
                400: 'BadRequest',
                403: 'Forbidden',
                503: 'ServiceUnavailable',
            }.get(exception.status, 'InternalError')
            return kubernetes_status_response(
                exception.status, reason, exception.reason
            )
        except (
            kubernetes_asyncio.client.exceptions.ApiException,
            aiohttp.ClientError,
            asyncio.TimeoutError,
        ):
            audit_log(
                'catalog_order_denied',
                user=session['user'],
                status=503,
                details={
                    'path': request.path,
                    'policy_code': 'catalog_item_lookup_failed',
                },
            )
            return kubernetes_status_response(
                503,
                'ServiceUnavailable',
                'Unable to validate catalog order',
            )

        response = await api_client.call_api(
            request.path,
            request.method,
            auth_settings = ['BearerToken'],
            body = request_body,
            header_params = header_params,
            query_params = [(k, v) for k, v in request.query.items()] if request.query else None,
            _preload_content = False,
        )
        data = json.loads(await response.read())

        parsed_path = parse_k8s_path(request.path)
        if (
            request.method == 'GET'
            and parsed_path
            and parsed_path.get('api_group') == 'babylon.gpte.redhat.com'
            and parsed_path.get('plural') == 'catalogitems'
            and not session.get('admin')
        ):
            groups = session.get('groups', [])
            if not isinstance(groups, list):
                groups = []
            if 'items' in data:
                data['items'] = [
                    item for item in data['items']
                    if catalog_item_is_visible(item, groups)
                ]
            elif not catalog_item_is_visible(data, groups):
                raise web.HTTPNotFound()

        # Strip out metadata.managedFields
        data['metadata'].pop('managedFields', None)
        for item in data.get('items', []):
            item['metadata'].pop('managedFields', None)

        headers={
            key: val for key, val in response.headers.items()
            if key.lower() not in ('content-encoding', 'content-length', 'content-type', 'transfer-encoding')
        }

        data = gzip.compress(bytes(json.dumps(data), 'utf-8'), compresslevel=5)
        headers['Content-Encoding'] = 'gzip'
        headers['Content-Type'] = 'application/json'

        if request.method != 'GET':
            audit_log_api_action(
                user=session['user'],
                effective_user=api_client.default_headers.get('Impersonate-User'),
                method=request.method,
                path=request.path,
                status=response.status,
                body=request_body,
            )

        return web.Response(
            body=data,
            headers=headers,
            status=response.status,
        )
    except kubernetes_asyncio.client.exceptions.ApiException as exception:
        if request.method != 'GET':
            audit_log_api_action(
                user=session['user'],
                effective_user=api_client.default_headers.get('Impersonate-User'),
                method=request.method,
                path=request.path,
                status=exception.status,
                body=request_body,
            )
        if exception.body:
            return web.Response(
                body=exception.body,
                headers={"Content-Type": "application/json"},
                status=exception.status,
            )
        return web.Response(
            status=exception.status,
        )
    finally:
        if opened_api_client:
            await api_client.close()


def kubernetes_status_response(status, reason, message):
    return web.json_response({
        'apiVersion': 'v1',
        'kind': 'Status',
        'status': 'Failure',
        'reason': reason,
        'message': message,
        'code': status,
    }, status=status)

def remove_cached_response(cache_key):
    global response_cache_bytes
    cached_response = response_cache.pop(cache_key, None)
    if cached_response:
        response_cache_bytes = max(0, response_cache_bytes - len(cached_response[0]))
    return cached_response


def get_cached_response(cache_key):
    if response_cache_max_entries <= 0 or response_cache_max_bytes <= 0:
        return None
    cached_response = response_cache.get(cache_key)
    if (
        cached_response
        and time.time() - cached_response[1] > response_cache_clean_interval
    ):
        remove_cached_response(cache_key)
        return None
    return cached_response


def cache_response(cache_key, raw_data, status, response_headers):
    global response_cache_bytes
    if (
        not 200 <= status < 300
        or response_cache_max_entries <= 0
        or response_cache_max_bytes <= 0
        or len(raw_data) > response_cache_max_bytes
    ):
        return
    remove_cached_response(cache_key)
    response_cache[cache_key] = (raw_data, time.time(), status, response_headers)
    response_cache_bytes += len(raw_data)
    while (
        len(response_cache) > response_cache_max_entries
        or response_cache_bytes > response_cache_max_bytes
    ):
        remove_cached_response(next(iter(response_cache)))


async def response_cache_clean():
    """Periodically remove old cache entries to avoid memory leak."""
    try:
        while True:
            for key, value in list(response_cache.items()):
                cache_time = value[1]
                if time.time() - cache_time > response_cache_clean_interval:
                    remove_cached_response(key)
            await asyncio.sleep(response_cache_clean_interval)
    except asyncio.CancelledError:
        return

app = web.Application()
app.add_routes(routes)
app.on_startup.append(on_startup)
app.on_cleanup.append(on_cleanup)

if __name__ == '__main__':
    web.run_app(app)
