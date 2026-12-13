// Fixed destinations and instructions shared by the desktop connection forms.
export function apiSetupSteps(provider, stage, gettext) {
    if (provider === 'openai-api' && stage === 'key') {
        return [
            {text: gettext('In the OpenAI API platform, select the organization whose usage you want to monitor. An organization owner can create the key.')},
            {text: gettext('Open Admin keys, create an organization Admin API key and copy it when shown.'),
                label: gettext('Open OpenAI Admin keys'), url: 'https://platform.openai.com/settings/organization/admin-keys'},
            {text: gettext('Continue and paste the secret into the API key field in Elfvision.')},
        ];
    }
    if (provider === 'anthropic-api' && stage === 'key') {
        return [
            {text: gettext('If the Claude Console shows Individual Org, set up an organization or switch to one where you are an admin. Admin keys are unavailable in Individual Org.'),
                label: gettext('Open Claude organization settings'), url: 'https://platform.claude.com/settings/organization'},
            {text: gettext('In Admin keys, choose Create admin key, name the key, select an expiration and copy the secret when shown.'),
                label: gettext('Open Claude Console Admin keys'), url: 'https://platform.claude.com/keys/admin-keys'},
            {text: gettext('For Claude Enterprise, an Analytics key with read:analytics can read costs. Continue and paste the key into the API key field in Elfvision.'),
                label: gettext('Open Claude credential documentation'), url: 'https://platform.claude.com/docs/en/manage-claude/admin-api-keys'},
        ];
    }
    if (provider === 'openai-api' && stage === 'project') {
        return [
            {text: gettext('Select the same OpenAI organization, open your project and copy its ID beginning with proj_.'),
                label: gettext('Open OpenAI projects'), url: 'https://platform.openai.com/projects'},
            {text: gettext('Enter it to see the project’s rate limits. Leave the field empty for organization spending only.')},
        ];
    }
    if (provider !== 'gemini-api')
        return [];
    if (stage === 'project') {
        return [
            {text: gettext('Select the Google Cloud project used by your Gemini API key in Google AI Studio.'),
                label: gettext('Open Google AI Studio projects'), url: 'https://aistudio.google.com/projects'},
            {text: gettext('Open settings for that project in Google Cloud, then copy the numeric project number into the field below.'),
                label: gettext('Open Google Cloud project settings'), url: 'https://console.cloud.google.com/iam-admin/settings'},
        ];
    }
    if (stage === 'oauth') {
        return [
            {text: gettext('In the same project, configure the consent screen. For an external app in Testing, add your Google account under Audience → Test users. In Testing, you’ll need to sign in again after seven days.'),
                label: gettext('Open Google OAuth audience'), url: 'https://console.cloud.google.com/auth/audience'},
            {text: gettext('In Clients, create an OAuth client of type Desktop app and download its JSON.'),
                label: gettext('Open Google OAuth clients'), url: 'https://console.cloud.google.com/auth/clients'},
            {text: gettext('Continue and paste the downloaded JSON into the OAuth client field in Elfvision.')},
        ];
    }
    if (stage === 'signin') {
        return [
            {text: gettext('Sign in with the Google account that has access to the same Cloud project. If Google blocks a test app, check that this exact account is listed under Audience → Test users.'),
                label: gettext('Open Google OAuth audience'), url: 'https://console.cloud.google.com/auth/audience'},
            {text: gettext('Enable the Gemini API, Cloud Resource Manager, Service Usage and Cloud Monitoring in the project.'),
                label: gettext('Open Google Cloud API library'), url: 'https://console.cloud.google.com/apis/library'},
            {text: gettext('If Google denies access to quotas, check the project permissions for your Google account. The required permissions are resourcemanager.projects.get, serviceusage.quotas.get and monitoring.timeSeries.list.'),
                label: gettext('Open Google Cloud IAM'), url: 'https://console.cloud.google.com/iam-admin/iam'},
        ];
    }
    return [];
}
