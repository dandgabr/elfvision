# Provider data and permissions

Verified against the linked official documentation on **2026-12-09**. No live
account credentials or authenticated billing requests were used for this research.
Subscription quotas, organization costs, spending limits and prepaid balances are
separate values; they are never combined or inferred from token counts.

## Subscription connectors

Command Code uses an API key. Codex, Claude and Antigravity use browser OAuth 2
with PKCE and separately configured OAuth client details. Where the local tool
is supported, you can also use its read-only session credential and renew it in
the tool. Choose an authentication path in the [account tutorial](usage.md#oauth-and-local-tool-options).
These quota integrations are unofficial. Read the consent notices and
[provider access conditions](../README.md#provider-access-and-consent).

## API reporting connectors

| Connector | Credential | Fixed endpoint | Meaning |
|---|---|---|---|
| OpenAI API | Organization Admin API key, Bearer | `GET https://api.openai.com/v1/organization/costs` | UTC calendar-month organization costs in USD |
| OpenAI API, optional limit | Same | `GET https://api.openai.com/v1/organization/spend_limit` | Configured monthly threshold, returned in cents; not prepaid balance |
| OpenAI API, optional project | Same | `GET https://api.openai.com/v1/organization/projects/{project_id}/rate_limits` | Configured requests and tokens per minute and requests per day when reported per model |
| Anthropic API | Claude Console Admin API key or Claude Enterprise Analytics API key with `read:analytics`, sent as `x-api-key` | `GET https://api.anthropic.com/v1/organizations/analytics/cost` | UTC calendar-month costs after discounts and before credits. Decimal cent strings are converted to USD. |
| Anthropic API, optional rate limits | Claude Console Admin API key with access | `GET https://api.anthropic.com/v1/organizations/rate_limits` | Configured limits by model group |
| Anthropic API, optional usage-tier cap | Claude Console organization with early access | `GET https://api.anthropic.com/v1/organizations/spend_limits` | Enabled monthly usage-tier cap in USD, displayed separately from reported spend |

Use the Accounts page to replace a regular inference key with an authorized reporting
key. A saved key and a completed vault binding confirm local storage. The provider
decides whether that key can read the organization’s costs.

When OpenAI returns a configured monthly limit, Elfvision shows the reported costs
and the amount left within that limit. Costs display on their own when the limit
is unavailable. Configured request and token limits do not report concurrent
utilization or remaining capacity. Anthropic Analytics returns organization costs
with a reporting lag and can omit separately billed charges. The spend card shows
the provider's data timestamp separately from the time Elfvision last queried.
The Anthropic connector still requests configured rate limits and the usage-tier
cap when that month's cost data is pending. Check prepaid credit balances on the
[OpenAI billing page](https://platform.openai.com/settings/organization/billing/overview)
or the [Claude Console billing page](https://platform.claude.com/settings/billing).

Pages and response sizes are bounded. Incomplete or inconsistent pagination is
rejected rather than shown as a complete total. These totals and their time
windows remain separate for each connector, including multiple accounts from the
same provider. Cache records retain normalized display metrics, not raw responses
or member identities. Credentials remain in the desktop keyring.

OpenRouter and Cursor are currently unavailable. Existing account records and
vault references are preserved locally as dormant data. They are excluded from
the selector and from quota polling.

Primary sources:

- [OpenAI organization costs](https://developers.openai.com/api/reference/resources/admin/subresources/organization/subresources/usage/methods/costs), [spending limit](https://developers.openai.com/api/reference/resources/admin/subresources/organization/subresources/spend_limit/methods/retrieve), [project rate limits](https://developers.openai.com/api/reference/resources/admin/subresources/organization/subresources/projects/subresources/rate_limits/methods/list_rate_limits).
- [Anthropic Usage and Cost Analytics API](https://platform.claude.com/docs/en/manage-claude/usage-cost-analytics-api), [organization rate limits](https://platform.claude.com/docs/en/api/http/organization/rate_limits/list), [spend limits](https://platform.claude.com/docs/en/api/http/beta/organization/spend_limits/list).

## Google AI Studio

1. In Elfvision, add **Google AI Studio** and enter the numeric project number
   shown in Google Cloud. If that project is already connected, Elfvision opens
   its existing setup.
2. If prompted, create a **Desktop app** OAuth client in Google Cloud and paste
   the downloaded client JSON in Elfvision. Configure the OAuth consent screen
   and add your Google account as a test user if the app is in testing mode.
3. Sign in with the Google account that has access to the project. You can
   resume the setup from Accounts if you close it midway.

Enable the Gemini API, Cloud Resource Manager, Service Usage and Cloud
Monitoring APIs for the project. The Google account needs
`resourcemanager.projects.get`, `serviceusage.quotas.get` and `monitoring.timeSeries.list`
on that project. Elfvision polls every five minutes. It shows published
configured limits for recognized Gemini request and input-token quotas. The
usage percentage appears when a recent minute of Cloud Monitoring data can be
matched to the effective quota. The Google AI Studio panel can show additional
limits and dimensions. [Desktop OAuth](https://developers.google.com/identity/protocols/oauth2/native-app) · [AI Studio quotas](https://aistudio.google.com/rate-limit)

To validate the Google Cloud responses separately, pipe a short-lived access
token into `gjs -m tools/gemini-quota-check.js PROJECT_NUMBER`. The probe prints
the sample timestamp and usage percentages when available.

Sources: [Gemini rate limits](https://ai.google.dev/gemini-api/docs/rate-limits),
[Gemini billing](https://ai.google.dev/gemini-api/docs/billing),
[Google Cloud quota metrics](https://docs.cloud.google.com/service-usage/docs/reference/rest/v1beta1/services.consumerQuotaMetrics/list),
[Cloud Monitoring time series](https://docs.cloud.google.com/monitoring/api/ref_v3/rest/v3/projects.timeSeries/list),
[Z.ai Coding Plan FAQ](https://docs.z.ai/devpack/faq),
[Z.ai documentation index](https://docs.z.ai/llms.txt).

## Demo and deletion

Demo has its own persistent connector registry, initially including Example
Credits. New reporting providers have synthetic fixtures; no provider requests,
browser authentication, or live keyring reads occur in Demo. Removing all demo
connectors leaves an empty list, including after restart. General's Restore
configuration preserves registries and credentials. Accounts' Delete all
connectors removes only the currently selected Live or Demo source.

Live deletion keeps durable safety fences until credentials, cached quota/alert
data and metadata have been removed successfully. The expanded provider registry
upgrades old deletion journals without dropping epochs, leases or blocks. An older
process with a smaller registry fails closed on expanded journal data; its leases
can require restart/boot recovery rather than silently becoming writable.
