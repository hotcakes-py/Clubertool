/**
 * Base de datos de rastreadores conocidos.
 * match: dominio (o sufijo). Se compara contra el hostname exacto o subdominios.
 * category: advertising | analytics | social | fingerprint | session | tagmanager | consent | email | telemetry
 */

const RAW = [
  // ---------- Publicidad ----------
  ['doubleclick.net', 'Google DoubleClick', 'advertising', 'Google'],
  ['googlesyndication.com', 'Google AdSense', 'advertising', 'Google'],
  ['googleadservices.com', 'Google Ads', 'advertising', 'Google'],
  ['googleads.g.doubleclick.net', 'Google Ads', 'advertising', 'Google'],
  ['adservice.google.com', 'Google AdServices', 'advertising', 'Google'],
  ['pagead2.googlesyndication.com', 'Google AdSense', 'advertising', 'Google'],
  ['adnxs.com', 'AppNexus / Xandr', 'advertising', 'Microsoft'],
  ['adsrvr.org', 'The Trade Desk', 'advertising', 'The Trade Desk'],
  ['criteo.com', 'Criteo', 'advertising', 'Criteo'],
  ['criteo.net', 'Criteo', 'advertising', 'Criteo'],
  ['taboola.com', 'Taboola', 'advertising', 'Taboola'],
  ['outbrain.com', 'Outbrain', 'advertising', 'Outbrain'],
  ['pubmatic.com', 'PubMatic', 'advertising', 'PubMatic'],
  ['rubiconproject.com', 'Magnite (Rubicon)', 'advertising', 'Magnite'],
  ['magnite.com', 'Magnite', 'advertising', 'Magnite'],
  ['openx.net', 'OpenX', 'advertising', 'OpenX'],
  ['casalemedia.com', 'Index Exchange', 'advertising', 'Index Exchange'],
  ['33across.com', '33Across', 'advertising', '33Across'],
  ['3lift.com', 'TripleLift', 'advertising', 'TripleLift'],
  ['sovrn.com', 'Sovrn', 'advertising', 'Sovrn'],
  ['gumgum.com', 'GumGum', 'advertising', 'GumGum'],
  ['sharethrough.com', 'Sharethrough', 'advertising', 'Sharethrough'],
  ['teads.tv', 'Teads', 'advertising', 'Teads'],
  ['smartadserver.com', 'Smart AdServer', 'advertising', 'Equativ'],
  ['adform.net', 'Adform', 'advertising', 'Adform'],
  ['amazon-adsystem.com', 'Amazon Ads', 'advertising', 'Amazon'],
  ['media.net', 'Media.net', 'advertising', 'Media.net'],
  ['yieldmo.com', 'Yieldmo', 'advertising', 'Yieldmo'],
  ['zemanta.com', 'Zemanta', 'advertising', 'Outbrain'],
  ['loopme.me', 'LoopMe', 'advertising', 'LoopMe'],
  ['plista.com', 'Plista', 'advertising', 'Plista'],
  ['adroll.com', 'AdRoll', 'advertising', 'NextRoll'],
  ['bing.com/bat.js', 'Microsoft Advertising UET', 'advertising', 'Microsoft'],
  ['bat.bing.com', 'Microsoft Advertising UET', 'advertising', 'Microsoft'],
  ['ads-twitter.com', 'X Ads', 'advertising', 'X'],
  ['ads.linkedin.com', 'LinkedIn Ads', 'advertising', 'Microsoft'],
  ['ads.pinterest.com', 'Pinterest Ads', 'advertising', 'Pinterest'],
  ['ads.tiktok.com', 'TikTok Ads', 'advertising', 'ByteDance'],
  ['analytics.tiktok.com', 'TikTok Pixel', 'advertising', 'ByteDance'],
  ['quora.com/_/ads', 'Quora Ads', 'advertising', 'Quora'],
  ['redditstatic.com/ads', 'Reddit Ads', 'advertising', 'Reddit'],
  ['stackadapt.com', 'StackAdapt', 'advertising', 'StackAdapt'],
  ['adzerk.net', 'Adzerk / Kevel', 'advertising', 'Kevel'],
  ['lijit.com', 'Sovrn / Lijit', 'advertising', 'Sovrn'],
  ['contextweb.com', 'PulsePoint', 'advertising', 'PulsePoint'],
  ['crwdcntrl.net', 'Lotame', 'advertising', 'Lotame'],
  ['demdex.net', 'Adobe Audience Manager', 'advertising', 'Adobe'],
  ['everesttech.net', 'Adobe Advertising Cloud', 'advertising', 'Adobe'],
  ['rlcdn.com', 'LiveRamp', 'advertising', 'LiveRamp'],
  ['agkn.com', 'Neustar / TransUnion', 'advertising', 'TransUnion'],
  ['bluekai.com', 'Oracle BlueKai', 'advertising', 'Oracle'],
  ['krxd.net', 'Salesforce Krux', 'advertising', 'Salesforce'],
  ['exelator.com', 'Nielsen eXelate', 'advertising', 'Nielsen'],
  ['turn.com', 'Amobee', 'advertising', 'Amobee'],
  ['mathtag.com', 'MediaMath', 'advertising', 'MediaMath'],
  ['tribalfusion.com', 'Tribal Fusion', 'advertising', 'Exponential'],
  ['yieldlab.net', 'Yieldlab', 'advertising', 'Yieldlab'],
  ['stickyadstv.com', 'FreeWheel StickyADS', 'advertising', 'Comcast'],
  ['innovid.com', 'Innovid', 'advertising', 'Innovid'],
  ['moatads.com', 'Oracle Moat', 'advertising', 'Oracle'],
  ['serving-sys.com', 'Sizmek / Amazon', 'advertising', 'Amazon'],
  ['flashtalking.com', 'Flashtalking', 'advertising', 'Flashtalking'],

  // ---------- Analítica ----------
  ['google-analytics.com', 'Google Analytics', 'analytics', 'Google'],
  ['analytics.google.com', 'Google Analytics', 'analytics', 'Google'],
  ['ssl.google-analytics.com', 'Google Analytics', 'analytics', 'Google'],
  ['region1.google-analytics.com', 'Google Analytics', 'analytics', 'Google'],
  ['googletagmanager.com', 'Google Tag Manager', 'tagmanager', 'Google'],
  ['googleoptimize.com', 'Google Optimize', 'analytics', 'Google'],
  ['hotjar.com', 'Hotjar', 'session', 'Contentsquare'],
  ['hotjar.io', 'Hotjar', 'session', 'Contentsquare'],
  ['mixpanel.com', 'Mixpanel', 'analytics', 'Mixpanel'],
  ['segment.com', 'Segment', 'analytics', 'Twilio'],
  ['segment.io', 'Segment', 'analytics', 'Twilio'],
  ['amplitude.com', 'Amplitude', 'analytics', 'Amplitude'],
  ['heap.io', 'Heap', 'analytics', 'Contentsquare'],
  ['heapanalytics.com', 'Heap', 'analytics', 'Contentsquare'],
  ['fullstory.com', 'FullStory', 'session', 'FullStory'],
  ['mouseflow.com', 'Mouseflow', 'session', 'Mouseflow'],
  ['luckyorange.com', 'Lucky Orange', 'session', 'Lucky Orange'],
  ['clarity.ms', 'Microsoft Clarity', 'session', 'Microsoft'],
  ['smartlook.com', 'Smartlook', 'session', 'Cisco'],
  ['inspectlet.com', 'Inspectlet', 'session', 'Inspectlet'],
  ['crazyegg.com', 'Crazy Egg', 'session', 'Crazy Egg'],
  ['quantcast.com', 'Quantcast', 'analytics', 'Quantcast'],
  ['quantserve.com', 'Quantcast', 'analytics', 'Quantcast'],
  ['scorecardresearch.com', 'Comscore', 'analytics', 'Comscore'],
  ['comscore.com', 'Comscore', 'analytics', 'Comscore'],
  ['nielsen.com', 'Nielsen', 'analytics', 'Nielsen'],
  ['imrworldwide.com', 'Nielsen', 'analytics', 'Nielsen'],
  ['chartbeat.com', 'Chartbeat', 'analytics', 'Chartbeat'],
  ['parsely.com', 'Parse.ly', 'analytics', 'WordPress VIP'],
  ['newrelic.com', 'New Relic', 'telemetry', 'New Relic'],
  ['nr-data.net', 'New Relic', 'telemetry', 'New Relic'],
  ['datadoghq-browser-agent.com', 'Datadog RUM', 'telemetry', 'Datadog'],
  ['sentry.io', 'Sentry', 'telemetry', 'Functional Software'],
  ['bugsnag.com', 'Bugsnag', 'telemetry', 'SmartBear'],
  ['rollbar.com', 'Rollbar', 'telemetry', 'Rollbar'],
  ['logrocket.com', 'LogRocket', 'session', 'LogRocket'],
  ['logrocket.io', 'LogRocket', 'session', 'LogRocket'],
  ['mc.yandex.ru', 'Yandex Metrica', 'analytics', 'Yandex'],
  ['metrika.yandex.ru', 'Yandex Metrica', 'analytics', 'Yandex'],
  ['hm.baidu.com', 'Baidu Tongji', 'analytics', 'Baidu'],
  ['cnzz.com', 'CNZZ / Umeng', 'analytics', 'Alibaba'],
  ['umeng.com', 'Umeng', 'analytics', 'Alibaba'],
  ['matomo.cloud', 'Matomo (nube)', 'analytics', 'Matomo'],
  ['plausible.io', 'Plausible', 'analytics', 'Plausible'],
  ['fathom-analytics.com', 'Fathom', 'analytics', 'Fathom'],
  ['simpleanalytics.com', 'Simple Analytics', 'analytics', 'Simple Analytics'],
  ['posthog.com', 'PostHog', 'analytics', 'PostHog'],
  ['vercel-insights.com', 'Vercel Analytics', 'analytics', 'Vercel'],
  ['va.vercel-scripts.com', 'Vercel Analytics', 'analytics', 'Vercel'],
  ['cloudflareinsights.com', 'Cloudflare Insights', 'analytics', 'Cloudflare'],
  ['static.cloudflareinsights.com', 'Cloudflare Insights', 'analytics', 'Cloudflare'],
  ['histats.com', 'Histats', 'analytics', 'Histats'],
  ['statcounter.com', 'StatCounter', 'analytics', 'StatCounter'],

  // ---------- Redes sociales / embeds ----------
  ['connect.facebook.net', 'Facebook Pixel / SDK', 'social', 'Meta'],
  ['facebook.com/tr', 'Facebook Pixel', 'social', 'Meta'],
  ['facebook.net', 'Meta SDK', 'social', 'Meta'],
  ['platform.twitter.com', 'X Embed', 'social', 'X'],
  ['syndication.twitter.com', 'X Embed', 'social', 'X'],
  ['static.ads-twitter.com', 'X Ads', 'social', 'X'],
  ['platform.linkedin.com', 'LinkedIn Insight', 'social', 'Microsoft'],
  ['snap.licdn.com', 'LinkedIn Insight', 'social', 'Microsoft'],
  ['sc-static.net', 'Snap Pixel', 'social', 'Snap'],
  ['tr.snapchat.com', 'Snap Pixel', 'social', 'Snap'],
  ['ct.pinterest.com', 'Pinterest Tag', 'social', 'Pinterest'],
  ['platform.instagram.com', 'Instagram Embed', 'social', 'Meta'],
  ['tiktok.com/embed', 'TikTok Embed', 'social', 'ByteDance'],
  ['vk.com/rtrg', 'VK Pixel', 'social', 'VK'],
  ['top-fwz1.mail.ru', 'Mail.ru Top', 'social', 'VK'],

  // ---------- Fingerprinting / antifraude ----------
  ['fingerprintjs.com', 'FingerprintJS', 'fingerprint', 'Fingerprint'],
  ['fpjs.io', 'FingerprintJS Pro', 'fingerprint', 'Fingerprint'],
  ['fpapi.io', 'FingerprintJS Pro', 'fingerprint', 'Fingerprint'],
  ['sift.com', 'Sift Science', 'fingerprint', 'Sift'],
  ['threatmetrix.com', 'ThreatMetrix', 'fingerprint', 'LexisNexis'],
  ['online-metrix.net', 'ThreatMetrix', 'fingerprint', 'LexisNexis'],
  ['maxmind.com', 'MaxMind', 'fingerprint', 'MaxMind'],
  ['iovation.com', 'Iovation', 'fingerprint', 'TransUnion'],
  ['perimeterx.net', 'HUMAN / PerimeterX', 'fingerprint', 'HUMAN'],
  ['px-cdn.net', 'HUMAN / PerimeterX', 'fingerprint', 'HUMAN'],
  ['datadome.co', 'DataDome', 'fingerprint', 'DataDome'],
  ['hsprotect.net', 'HS Protect', 'fingerprint', 'HUMAN'],
  ['clarity.ms/tag', 'Microsoft Clarity', 'session', 'Microsoft'],

  // ---------- Email marketing ----------
  ['klaviyo.com', 'Klaviyo', 'email', 'Klaviyo'],
  ['list-manage.com', 'Mailchimp', 'email', 'Intuit'],
  ['mailchimp.com', 'Mailchimp', 'email', 'Intuit'],
  ['hubspot.com', 'HubSpot', 'email', 'HubSpot'],
  ['hs-scripts.com', 'HubSpot', 'email', 'HubSpot'],
  ['hsforms.net', 'HubSpot Forms', 'email', 'HubSpot'],
  ['marketo.net', 'Marketo', 'email', 'Adobe'],
  ['mktoresp.com', 'Marketo', 'email', 'Adobe'],
  ['pardot.com', 'Pardot', 'email', 'Salesforce'],
  ['braze.com', 'Braze', 'email', 'Braze'],
  ['onesignal.com', 'OneSignal', 'email', 'OneSignal'],
  ['pushwoosh.com', 'Pushwoosh', 'email', 'Pushwoosh'],
  ['criteo.net/email', 'Criteo Email', 'email', 'Criteo'],

  // ---------- Consentimiento / CMP ----------
  ['cookiebot.com', 'Cookiebot', 'consent', 'Usercentrics'],
  ['consentmanager.net', 'Consentmanager', 'consent', 'Consentmanager'],
  ['onetrust.com', 'OneTrust', 'consent', 'OneTrust'],
  ['cookielaw.org', 'OneTrust', 'consent', 'OneTrust'],
  ['quantcast.mgr.consensu.org', 'Quantcast Choice', 'consent', 'Quantcast'],
  ['privacy-mgmt.com', 'Sourcepoint', 'consent', 'Sourcepoint'],
  ['sp-prod.net', 'Sourcepoint', 'consent', 'Sourcepoint'],
  ['usercentrics.eu', 'Usercentrics', 'consent', 'Usercentrics'],
  ['iubenda.com', 'Iubenda', 'consent', 'Iubenda']
];

function domainOnly(value) {
  // Algunas entradas llevan ruta ("facebook.com/tr"); para el match usamos el host.
  return value.split('/')[0].toLowerCase();
}

const DB = RAW.map(([match, name, category, company]) => ({
  domain: domainOnly(match),
  raw: match,
  name,
  category,
  company
}))
  // Los dominios más específicos primero.
  .sort((a, b) => b.domain.length - a.domain.length);

const CATEGORY_INFO = {
  advertising: { label: 'Publicidad', weight: 4, icon: '◉' },
  analytics: { label: 'Analítica', weight: 2, icon: '◔' },
  social: { label: 'Redes sociales', weight: 3, icon: '◈' },
  fingerprint: { label: 'Huella digital', weight: 6, icon: '◎' },
  session: { label: 'Grabación de sesión', weight: 4, icon: '▣' },
  tagmanager: { label: 'Gestor de etiquetas', weight: 2, icon: '◇' },
  consent: { label: 'Consentimiento', weight: 1, icon: '◇' },
  email: { label: 'Marketing', weight: 2, icon: '✉' },
  telemetry: { label: 'Telemetría', weight: 1, icon: '◌' }
};

export function lookupTracker(hostname) {
  const host = String(hostname || '').toLowerCase().replace(/\.$/, '');
  if (!host) return null;
  for (const entry of DB) {
    if (host === entry.domain || host.endsWith(`.${entry.domain}`)) return entry;
  }
  return null;
}

export function categoryInfo(category) {
  return CATEGORY_INFO[category] || { label: category || 'Otro', weight: 1, icon: '•' };
}

export function trackerWeight(category) {
  return categoryInfo(category).weight;
}

export const TRACKER_COUNT = DB.length;
