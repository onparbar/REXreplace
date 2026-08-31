const OAUTH_SCOPE =
  "read write profile update_profile billing create_organizations create_venues create_queues create_slideshowimages create_openinghours create_memberships create_licenseallocations";

export function isSingaConfigured(): boolean {
  return Boolean(
    process.env.SINGA_USERNAME?.trim() && process.env.SINGA_PASSWORD?.trim(),
  );
}

export function getSingaConfig() {
  const authUrl =
    process.env.SINGA_AUTH_URL?.trim() ||
    "https://admin.singa.com/api/auth/login";

  return {
    username: process.env.SINGA_USERNAME!.trim(),
    password: process.env.SINGA_PASSWORD!.trim(),
    apiHost: process.env.SINGA_API_HOST?.trim() || "api.singa.com",
    authUrl,
    authOrigin:
      process.env.SINGA_AUTH_ORIGIN?.trim() || new URL(authUrl).origin,
    oauthScope: process.env.SINGA_OAUTH_SCOPE?.trim() || OAUTH_SCOPE,
  };
}
