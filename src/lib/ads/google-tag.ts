import { ROOM_ADS_ID, type Gtag } from "./room-booking";

export type AdsWindow = Window & {
  gtag?: Gtag;
  dataLayer?: unknown[];
  onparRoomAdsConfigured?: boolean;
  onparRoomAdsNeedsScript?: boolean;
};

export function configureRoomAds(target: AdsWindow): void {
  target.dataLayer ??= [];
  const hadTag = typeof target.gtag === "function";
  // Google's command queue consumes Arguments objects, not ordinary arrays.
  // eslint-disable-next-line prefer-rest-params
  target.gtag ??= function () { target.dataLayer!.push(arguments); };
  const gtag = target.gtag;
  if (target.onparRoomAdsConfigured) {
    gtag("consent", "update", { ad_storage: "granted", ad_user_data: "granted", ad_personalization: "denied" });
    return;
  }
  gtag("consent", "default", { ad_storage: "denied", ad_user_data: "denied", ad_personalization: "denied", analytics_storage: "denied" });
  gtag("consent", "update", { ad_storage: "granted", ad_user_data: "granted", ad_personalization: "denied" });
  gtag("set", "ads_data_redaction", true);
  gtag("set", "url_passthrough", false);
  gtag("set", "linker", { domains: ["onparbar.com"], accept_incoming: true });
  const alreadyConfigured = target.dataLayer.some(entry => {
    const command = entry as { [index: number]: unknown } | null;
    return command?.[0] === "config" && command[1] === ROOM_ADS_ID;
  });
  if (!alreadyConfigured) {
    if (!hadTag) gtag("js", new Date());
    gtag("config", ROOM_ADS_ID, {
      send_page_view: false,
      page_location: `https://onparbookings.com${target.location.pathname}`,
      page_referrer: "",
      allow_ad_personalization_signals: false,
      allow_enhanced_conversions: false,
    });
  }
  target.onparRoomAdsConfigured = true;
}

export function denyRoomAds(target: AdsWindow): void {
  if (!target.onparRoomAdsConfigured) return;
  target.gtag?.("consent", "update", { ad_storage: "denied", ad_user_data: "denied", ad_personalization: "denied" });
}
