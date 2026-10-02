const OAUTH_SCOPE =
  "read write profile update_profile billing create_organizations create_venues create_queues create_slideshowimages create_openinghours create_memberships create_licenseallocations";

export function isSingaConfigured(): boolean {
  const hasBusinessApi = Boolean(
    process.env.SINGA_API_KEY?.trim() &&
      process.env.SINGA_ORGANIZATION_ID?.trim(),
  );
  const hasLegacyLogin = Boolean(
    process.env.SINGA_USERNAME?.trim() && process.env.SINGA_PASSWORD?.trim(),
  );
  return hasBusinessApi || hasLegacyLogin;
}

export function getSingaConfig() {
  const apiKey = process.env.SINGA_API_KEY?.trim();
  const organizationId = process.env.SINGA_ORGANIZATION_ID?.trim();
  const username = process.env.SINGA_USERNAME?.trim();
  const password = process.env.SINGA_PASSWORD?.trim();
  const authUrl =
    process.env.SINGA_AUTH_URL?.trim() ||
    "https://admin.singa.com/api/auth/login";

  return {
    businessApi:
      apiKey && organizationId
        ? {
            apiKey,
            organizationId,
            baseUrl:
              process.env.SINGA_BUSINESS_API_URL?.trim() ||
              "https://business-api.singa.com",
          }
        : null,
    legacy:
      username && password
        ? {
            username,
            password,
            apiHost: process.env.SINGA_API_HOST?.trim() || "api.singa.com",
            authUrl,
            authOrigin:
              process.env.SINGA_AUTH_ORIGIN?.trim() || new URL(authUrl).origin,
            oauthScope: process.env.SINGA_OAUTH_SCOPE?.trim() || OAUTH_SCOPE,
          }
        : null,
  };
}
