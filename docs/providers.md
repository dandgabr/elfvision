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
| Anthropic API | Claude Console Admin API key or Claude Enterprise Analytics API key with `read:analytics`, sent as `x-api-key` | `GET https://api.anthropic.com/v1/organizations/analytics/cost` | UTC calendar-month costs after discounts and before credits. Decimal cent strings are converted to USD. |

Use the Accounts page to replace a regular inference key with an authorized reporting
key. A saved key and a completed vault binding confirm local storage. The provider
decides whether that key can read the organization’s costs.

When OpenAI returns a configured monthly limit, Elfvision shows the reported costs
and the amount left within that limit. Costs display on their own when the limit
is unavailable. Anthropic Analytics returns organization costs with a reporting lag.
It can omit separately billed charges. Check prepaid credit balances on the
[OpenAI billing page](https://platform.openai.com/settings/organization/billing/overview)
or the [Claude Console billing page](https://platform.claude.com/spending/billing).

Pages and response sizes are bounded. Incomplete or inconsistent pagination is
rejected rather than shown as a complete total. These totals and their time
windows remain separate for each connector, including multiple accounts from the
same provider. Cache records retain normalized display metrics, not raw responses
or member identities. Credentials remain in the desktop keyring.

OpenRouter and Cursor are currently unavailable. Existing account records and
vault references are preserved locally as dormant data. They are excluded from
the selector and from quota polling.

Primary sources:

- [OpenAI organization costs](https://developers.openai.com/api/reference/resources/admin/subresources/organization/subresources/usage/methods/costs), [spending limit](https://developers.openai.com/api/reference/resources/admin/subresources/organization/subresources/spend_limit/methods/retrieve), [Admin API guide](https://developers.openai.com/api/docs/guides/admin-apis).
- [Anthropic Usage and Cost Analytics API](https://platform.claude.com/docs/en/manage-claude/usage-cost-analytics-api), [Claude API prepaid billing](https://support.claude.com/en/articles/8977456-how-do-i-pay-for-my-claude-api-usage).

## Gemini API and Z.ai: explicit limitations

Both are excluded from this version at the user’s explicit request, pending
further investigation for future versions. No published quota/balance endpoint
accessible with an ordinary key was verified. This records the accepted scope
change from the original request; neither is offered in the provider selector.

Gemini's ordinary key authenticates inference, while Cloud quota and monitoring
require a separate Google OAuth/IAM/project integration. That flow is not
implemented here. Z.ai's documented inference API and Coding Plan subscription are
separate services. Undocumented quota endpoints, browser cookies and copied
subscription tokens are not used.

Sources: [Gemini rate limits](https://ai.google.dev/gemini-api/docs/rate-limits),
[Gemini billing](https://ai.google.dev/gemini-api/docs/billing),
[Google Cloud quota metrics](https://docs.cloud.google.com/service-usage/docs/reference/rest/v1beta1/services.consumerQuotaMetrics/list),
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
