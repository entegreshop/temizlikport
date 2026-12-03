const http = require('http');
const https = require('https');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { BLOG_POSTS } = require('./blog-posts');

const PORT = process.env.PORT || 3080;
const PUBLIC_DIR = __dirname;
const DATA_DIR = path.join(__dirname, 'data');
const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
const SERVICES_FILE = path.join(DATA_DIR, 'services.json');
const RESERVATIONS_FILE = path.join(DATA_DIR, 'reservations.json');
const MARKETING_FILE = path.join(DATA_DIR, 'marketing.json');
const activeAdminTokens = new Set();

if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
if (!fs.existsSync(UPLOADS_DIR)) fs.mkdirSync(UPLOADS_DIR, { recursive: true });

function getAdminCredentials() {
  if (process.env.ADMIN_PASSWORD) {
    return {
      username: String(process.env.ADMIN_USERNAME || 'temizlikport').trim(),
      password: String(process.env.ADMIN_PASSWORD)
    };
  }
  const data = readJson(SERVICES_FILE, {});
  const auth = data.adminAuth || {};
  return {
    username: auth.username || process.env.ADMIN_USERNAME || 'temizlikport',
    password: auth.password || process.env.ADMIN_PASSWORD || 'Tp2026!Kurumsal'
  };
}

const DEFAULT_MARKETING = {
  searchEngines: { enabled: true, google: '', facebook: '', yandex: '', bing: '', pinterest: '', alexa: '' },
  facebookPixel: { enabled: true, pixelId: '', capiAccessToken: '', testEventCode: '', advancedMatching: true },
  googleAnalytics: { enabled: false, measurementId: '', apiSecret: '' },
  googleAds: { enabled: false, conversionId: '', purchaseLabel: '', whatsappLabel: '' },
  gtm: { enabled: false, containerId: '' },
  openaiAds: { enabled: false, pixelId: '', conversionApiKey: '' },
  tiktokPixel: { enabled: false, pixelId: '', eventsApiToken: '' },
  yandexMetrika: { enabled: false, counterId: '', webvisor: true },
  robotsTxt: { enabled: true, content: 'User-agent: *\nAllow: /\nDisallow: /admin\nDisallow: /admin.html\nDisallow: /api/\n\nSitemap: https://temizlikport.com/sitemap.xml\n' },
  llmsTxt: { enabled: true, content: '# TemizlikPort Kurumsal Hizmetler A.Ş.\n> https://temizlikport.com/\n\nKurumsal ofis ve plaza temizliği, inşaat ve tadilat sonrası temizlik, dış cephe cam temizliği (IRATA dağcı & saf su) ve fabrika/depo epoksi zemin temizliği.\n\n- Telefon & WhatsApp: +90 506 886 07 67\n- Site Haritası: https://temizlikport.com/sitemap.xml\n- SEO Blog: https://temizlikport.com/blog\n' },
  scripts: { enabled: true, head: '', bodyStart: '', bodyEnd: '' },
  verificationFiles: []
};

function readMarketingSettings() {
  const saved = readJson(MARKETING_FILE, null);
  const cfg = readJson(SERVICES_FILE, {});
  const tr = cfg.tracking || {};
  const merged = JSON.parse(JSON.stringify(DEFAULT_MARKETING));
  if (saved && typeof saved === 'object' && !Array.isArray(saved)) {
    for (const k of Object.keys(merged)) {
      if (saved[k] !== undefined) {
        merged[k] = Array.isArray(merged[k]) ? saved[k] : { ...merged[k], ...saved[k] };
      }
    }
  } else if (tr) {
    if (tr.metaPixelId) merged.facebookPixel.pixelId = tr.metaPixelId;
    if (tr.metaAccessToken) merged.facebookPixel.capiAccessToken = tr.metaAccessToken;
    if (tr.metaTestEventCode) merged.facebookPixel.testEventCode = tr.metaTestEventCode;
    if (tr.ga4MeasurementId) { merged.googleAnalytics.measurementId = tr.ga4MeasurementId; merged.googleAnalytics.enabled = true; }
    if (tr.gtmContainerId) { merged.gtm.containerId = tr.gtmContainerId; merged.gtm.enabled = true; }
    if (tr.googleAdsId) { merged.googleAds.conversionId = tr.googleAdsId; merged.googleAds.purchaseLabel = tr.googleAdsConversionLabel || ''; merged.googleAds.enabled = true; }
    if (tr.customHeadHtml) merged.scripts.head = tr.customHeadHtml;
    if (tr.customBodyHtml) merged.scripts.bodyEnd = tr.customBodyHtml;
  }
  return merged;
}

function extractVerifyToken(raw) {
  const str = String(raw || '').trim();
  if (!str) return '';
  const m = str.match(/content\s*=\s*["']([^"']+)["']/i);
  return m ? m[1].trim() : str;
}

function buildMarketingInjections(mkt) {
  const esc = (v) => String(v || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const headParts = [];
  const bodyStartParts = [];
  const bodyEndParts = [];

  if (mkt.searchEngines?.enabled !== false) {
    const se = mkt.searchEngines || {};
    const g = extractVerifyToken(se.google);
    const fb = extractVerifyToken(se.facebook);
    const yn = extractVerifyToken(se.yandex);
    const bg = extractVerifyToken(se.bing);
    const pn = extractVerifyToken(se.pinterest);
    const ax = extractVerifyToken(se.alexa);
    if (g) headParts.push(`<meta name="google-site-verification" content="${esc(g)}" />`);
    if (fb) headParts.push(`<meta name="facebook-domain-verification" content="${esc(fb)}" />`);
    if (yn) headParts.push(`<meta name="yandex-verification" content="${esc(yn)}" />`);
    if (bg) headParts.push(`<meta name="msvalidate.01" content="${esc(bg)}" />`);
    if (pn) headParts.push(`<meta name="p:domain_verify" content="${esc(pn)}" />`);
    if (ax) headParts.push(`<meta name="alexaVerifyID" content="${esc(ax)}" />`);
  }

  if (mkt.gtm?.enabled && mkt.gtm?.containerId) {
    const safeGtm = esc(mkt.gtm.containerId.trim());
    headParts.push(`<script>(function(w,d,s,l,i){w[l]=w[l]||[];w[l].push({'gtm.start':new Date().getTime(),event:'gtm.js'});var f=d.getElementsByTagName(s)[0],j=d.createElement(s),dl=l!='dataLayer'?'&l='+l:'';j.async=true;j.src='https://www.googletagmanager.com/gtm.js?id='+i+dl;f.parentNode.insertBefore(j,f);})(window,document,'script','dataLayer','${safeGtm}');</script>`);
    bodyStartParts.push(`<noscript><iframe src="https://www.googletagmanager.com/ns.html?id=${safeGtm}" height="0" width="0" style="display:none;visibility:hidden"></iframe></noscript>`);
  }

  const ga4Id = (mkt.googleAnalytics?.enabled && mkt.googleAnalytics?.measurementId) ? mkt.googleAnalytics.measurementId.trim() : '';
  const gAdsId = (mkt.googleAds?.enabled && mkt.googleAds?.conversionId) ? mkt.googleAds.conversionId.trim() : '';
  const primaryGtag = ga4Id || gAdsId;
  if (primaryGtag) {
    headParts.push(`<script async src="https://www.googletagmanager.com/gtag/js?id=${esc(primaryGtag)}"></script>`);
    headParts.push(`<script>window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag('js',new Date());${ga4Id ? `gtag('config','${esc(ga4Id)}');` : ''}${gAdsId ? `gtag('config','${esc(gAdsId)}');` : ''}</script>`);
  }

  if (mkt.facebookPixel?.enabled !== false && mkt.facebookPixel?.pixelId) {
    const safeFb = esc(mkt.facebookPixel.pixelId.trim());
    headParts.push(`<script>!function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,document,'script','https://connect.facebook.net/en_US/fbevents.js');fbq('init','${safeFb}');fbq('track','PageView');</script>`);
  }

  if (mkt.tiktokPixel?.enabled && mkt.tiktokPixel?.pixelId) {
    const safeTt = esc(mkt.tiktokPixel.pixelId.trim());
    headParts.push(`<script>!function(w,d,t){w.TiktokAnalyticsObject=t;var ttq=w[t]=w[t]||[];ttq.methods=["page","track","identify","instances","debug","on","off","once","ready","alias","group","enableCookie","disableCookie"],ttq.setAndDefer=function(t,e){t[e]=function(){t.push([e].concat(Array.prototype.slice.call(arguments,0)))}};for(var i=0;i<ttq.methods.length;i++)ttq.setAndDefer(ttq,ttq.methods[i]);ttq.load=function(e,n){var i="https://analytics.tiktok.com/i18n/pixel/events.js";ttq._i=ttq._i||{},ttq._i[e]=[],ttq._t=ttq._t||{},ttq._t[e]=+new Date,ttq._o=ttq._o||{},ttq._o[e]=n||{};var o=document.createElement("script");o.type="text/javascript",o.async=!0,o.src=i+"?sdkid="+e+"&lib="+t;var a=document.getElementsByTagName("script")[0];a.parentNode.insertBefore(o,a)};ttq.load('${safeTt}');ttq.page()}(window,document,'ttq');</script>`);
  }

  if (mkt.yandexMetrika?.enabled && mkt.yandexMetrika?.counterId) {
    const ymId = String(mkt.yandexMetrika.counterId).replace(/[^0-9]/g, '');
    if (ymId) {
      headParts.push(`<script>(function(m,e,t,r,i,k,a){m[i]=m[i]||function(){(m[i].a=m[i].a||[]).push(arguments)};m[i].l=1*new Date();k=e.createElement(t),a=e.getElementsByTagName(t)[0],k.async=1,k.src=r,a.parentNode.insertBefore(k,a)})(window,document,"script","https://mc.yandex.ru/metrika/tag.js","ym");ym(${ymId},"init",{clickmap:true,trackLinks:true,accurateTrackBounce:true,webvisor:${mkt.yandexMetrika.webvisor !== false}});</script>`);
    }
  }

  if (mkt.openaiAds?.enabled && mkt.openaiAds?.pixelId) {
    headParts.push(`<meta name="openai-ads-pixel" content="${esc(mkt.openaiAds.pixelId.trim())}" />`);
  }

  if (mkt.scripts?.enabled !== false) {
    if (mkt.scripts?.head && String(mkt.scripts.head).trim()) headParts.push(String(mkt.scripts.head).trim());
    if (mkt.scripts?.bodyStart && String(mkt.scripts.bodyStart).trim()) bodyStartParts.push(String(mkt.scripts.bodyStart).trim());
    if (mkt.scripts?.bodyEnd && String(mkt.scripts.bodyEnd).trim()) bodyEndParts.push(String(mkt.scripts.bodyEnd).trim());
  }

  return {
    headHtml: headParts.join('\n  '),
    bodyStartHtml: bodyStartParts.join('\n  '),
    bodyEndHtml: bodyEndParts.join('\n  ')
  };
}

function verifyAdmin(req) {
  const authHeader = req.headers['authorization'] || '';
  const token = authHeader.replace(/^Bearer\s+/i, '').trim();
  return Boolean(token && activeAdminTokens.has(token));
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp'
};

function readJson(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf-8'));
  } catch {
    return fallback;
  }
}

function writeJson(filePath, data) {
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf-8');
}

function sendJson(res, status, payload) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, x-publishable-api-key'
  });
  res.end(JSON.stringify(payload));
}

function parseBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', chunk => {
      raw += chunk;
      if (raw.length > 10 * 1024 * 1024) req.destroy();
    });
    req.on('end', () => {
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch (e) {
        reject(e);
      }
    });
    req.on('error', reject);
  });
}

function buildCorporateSvgLogo(companyName) {
  const clean = String(companyName || 'KURUMSAL').replace(/[<>&"']/g, '').toUpperCase();
  const initial = clean.charAt(0) || 'T';
  const colors = ['#0284c7', '#1d4ed8', '#059669', '#0f172a', '#4f46e5', '#0891b2'];
  const color = colors[clean.length % colors.length];
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 260 64'><rect x='8' y='14' width='36' height='36' rx='9' fill='${color}'/><text x='26' y='39' text-anchor='middle' font-family='Space Grotesk, Arial, sans-serif' font-size='18' font-weight='900' fill='#ffffff'>${initial}</text><text x='54' y='39' font-family='Space Grotesk, Arial, sans-serif' font-size='17' font-weight='800' fill='#0f172a'>${clean.substring(0, 18)}</text></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

function saveBase64Logo(base64Str, prefix = 'ref') {
  if (!base64Str || typeof base64Str !== 'string') return '';
  const match = base64Str.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
  if (!match) return base64Str;
  const mime = match[1];
  const b64 = match[2];
  let ext = 'png';
  if (mime.includes('svg')) ext = 'svg';
  else if (mime.includes('jpeg') || mime.includes('jpg')) ext = 'jpg';
  else if (mime.includes('webp')) ext = 'webp';

  const filename = `${prefix}-${Date.now()}-${Math.floor(100 + Math.random() * 900)}.${ext}`;
  fs.writeFileSync(path.join(UPLOADS_DIR, filename), Buffer.from(b64, 'base64'));
  return `/api/media/${filename}`;
}

function sha256Hash(val) {
  if (!val) return undefined;
  const normalized = String(val).trim().toLowerCase();
  if (!normalized) return undefined;
  return crypto.createHash('sha256').update(normalized).digest('hex');
}

function dispatchMetaCapiEvent({ tracking, eventName, eventSourceUrl, clientIp, userAgent, customData, userData }) {
  return new Promise((resolve) => {
    const pixelId = String((tracking && tracking.metaPixelId) || '').trim();
    const accessToken = String((tracking && tracking.metaAccessToken) || '').trim();
    if (!pixelId || !accessToken) {
      return resolve({ skipped: true, reason: 'Meta Pixel ID veya CAPI Access Token tanımlı değil' });
    }

    const cleanPhone = String((userData && userData.phone) || '').replace(/\D/g, '');
    const normalizedPhone = cleanPhone.startsWith('0') ? '9' + cleanPhone : (cleanPhone && !cleanPhone.startsWith('90') ? '90' + cleanPhone : cleanPhone);

    const userPayload = {
      client_ip_address: clientIp || undefined,
      client_user_agent: userAgent || undefined
    };
    if (normalizedPhone) userPayload.ph = [sha256Hash(normalizedPhone)];
    if (userData && userData.company) userPayload.fn = [sha256Hash(userData.company)];

    const eventPayload = {
      data: [
        {
          event_name: eventName || 'Lead',
          event_time: Math.floor(Date.now() / 1000),
          action_source: 'website',
          event_source_url: eventSourceUrl || 'https://temizlikport.com',
          user_data: userPayload,
          custom_data: customData || { currency: 'TRY', value: 0 }
        }
      ]
    };

    if (tracking.metaTestEventCode && String(tracking.metaTestEventCode).trim()) {
      eventPayload.test_event_code = String(tracking.metaTestEventCode).trim();
    }

    const postBody = JSON.stringify(eventPayload);
    const reqOpts = {
      hostname: 'graph.facebook.com',
      path: `/v19.0/${encodeURIComponent(pixelId)}/events?access_token=${encodeURIComponent(accessToken)}`,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(postBody)
      }
    };

    const fbReq = https.request(reqOpts, (fbRes) => {
      let raw = '';
      fbRes.on('data', d => { raw += d; });
      fbRes.on('end', () => {
        try {
          resolve({ status: fbRes.statusCode, response: JSON.parse(raw) });
        } catch {
          resolve({ status: fbRes.statusCode, raw });
        }
      });
    });
    fbReq.on('error', (err) => resolve({ error: err.message }));
    fbReq.write(postBody);
    fbReq.end();
  });
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') {
    return sendJson(res, 200, { ok: true });
  }

  const parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = parsedUrl.pathname;

  // 1. Healthcheck
  if (pathname === '/api/health') {
    return sendJson(res, 200, { status: 'ok', platform: 'temizlikport.com', engine: 'Astro SSR + MedusaJS' });
  }

  // 1b. Admin Authentication Endpoints (/api/admin/login, /api/admin/logout, /api/admin/credentials)
  if (pathname === '/api/admin/login' && req.method === 'POST') {
    try {
      const body = await parseBody(req);
      const inputUser = String(body.username || '').trim().toLowerCase();
      const inputPass = String(body.password || '').trim();
      const creds = getAdminCredentials();
      const validUser = inputUser === creds.username.toLowerCase() || (creds.username === 'temizlikport' && inputUser === 'admin');

      if (validUser && inputPass === creds.password) {
        const token = crypto.randomBytes(24).toString('hex');
        activeAdminTokens.add(token);
        return sendJson(res, 200, { success: true, token, username: creds.username });
      }
      return sendJson(res, 401, { success: false, error: 'Kullanıcı adı veya şifre hatalı!' });
    } catch (e) {
      return sendJson(res, 400, { success: false, error: 'Geçersiz istek.' });
    }
  }

  if (pathname === '/api/admin/logout' && req.method === 'POST') {
    const authHeader = req.headers['authorization'] || '';
    const token = authHeader.replace(/^Bearer\s+/i, '').trim();
    if (token) activeAdminTokens.delete(token);
    return sendJson(res, 200, { success: true });
  }

  if (pathname === '/api/admin/credentials' && req.method === 'POST') {
    if (!verifyAdmin(req)) {
      return sendJson(res, 401, { success: false, error: 'Yetkisiz erişim.' });
    }
    try {
      const body = await parseBody(req);
      const newUsername = String(body.username || '').trim();
      const newPassword = String(body.password || '').trim();
      if (!newUsername || newPassword.length < 6) {
        return sendJson(res, 400, { success: false, error: 'Kullanıcı adı zorunludur ve şifre en az 6 karakter olmalıdır.' });
      }
      const current = readJson(SERVICES_FILE, {});
      current.adminAuth = { username: newUsername, password: newPassword };
      writeJson(SERVICES_FILE, current);
      return sendJson(res, 200, { success: true, username: newUsername });
    } catch (e) {
      return sendJson(res, 400, { success: false, error: e.message });
    }
  }

  // 2. Serve Uploaded Media (/api/media/:filename)
  const mediaMatch = pathname.match(/^\/api\/media\/([a-zA-Z0-9_.-]+)$/);
  if (mediaMatch && req.method === 'GET') {
    const file = path.basename(mediaMatch[1]);
    const fullPath = path.join(UPLOADS_DIR, file);
    if (!fs.existsSync(fullPath)) {
      res.writeHead(404);
      return res.end('Not found');
    }
    const ext = path.extname(file).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
    return fs.createReadStream(fullPath).pipe(res);
  }

  // 3. MedusaJS Store API Compatible Endpoint: GET /store/products
  if (pathname === '/store/products' && req.method === 'GET') {
    const storeData = readJson(SERVICES_FILE, { services: [] });
    const products = (storeData.services || []).map(s => ({
      id: s.id,
      title: s.title,
      handle: s.handle,
      subtitle: s.subtitle,
      description: s.description,
      variants: [
        {
          id: s.medusaVariantId,
          title: 'Standart Kurumsal Paket',
          prices: [{ currency_code: 'try', amount: Number(s.basePriceTL || 2450) * 100 }]
        }
      ],
      metadata: {
        service_category: s.code,
        base_fee_tl: s.baseFee,
        rate_per_sqm_tl: s.ratePerSqm,
        unit_label: s.unitLabel,
        badge: s.badge,
        features: s.features
      }
    }));
    return sendJson(res, 200, { products, count: products.length });
  }

  // 4. GET & POST /api/services (Full Pricing Rules, Services, Frequencies, Addons, References & Tracking)
  if (pathname === '/api/services' && req.method === 'GET') {
    const data = readJson(SERVICES_FILE, {
      settings: {},
      tracking: {},
      frequencies: [],
      addons: [],
      services: [],
      referencesSettings: {},
      references: []
    });
    const isAdmin = verifyAdmin(req);
    const safeData = { ...data };
    delete safeData.adminAuth;

    if (!isAdmin && safeData.tracking) {
      safeData.tracking = {
        ...safeData.tracking,
        metaAccessToken: undefined
      };
    } else if (isAdmin) {
      safeData.adminUsername = getAdminCredentials().username;
    }

    return sendJson(res, 200, { success: true, ...safeData });
  }

  if (pathname === '/api/services' && req.method === 'POST') {
    if (!verifyAdmin(req)) {
      return sendJson(res, 401, { success: false, error: 'Yetkisiz erişim. Lütfen yönetici girişi yapın.' });
    }
    try {
      const body = await parseBody(req);
      const current = readJson(SERVICES_FILE, {});
      const updated = {
        ...current,
        settings: body.settings ? { ...current.settings, ...body.settings } : current.settings,
        tracking: body.tracking ? { ...(current.tracking || {}), ...body.tracking } : (current.tracking || {}),
        frequencies: Array.isArray(body.frequencies) ? body.frequencies : current.frequencies,
        addons: Array.isArray(body.addons) ? body.addons : current.addons,
        services: Array.isArray(body.services) ? body.services : current.services,
        referencesSettings: body.referencesSettings
          ? { ...current.referencesSettings, ...body.referencesSettings }
          : current.referencesSettings,
        references: Array.isArray(body.references) ? body.references : current.references
      };
      writeJson(SERVICES_FILE, updated);
      const safeUpdated = { ...updated };
      delete safeUpdated.adminAuth;
      return sendJson(res, 200, { success: true, ...safeUpdated });
    } catch (e) {
      return sendJson(res, 400, { success: false, error: e.message });
    }
  }

  // 4b. GET /api/tracking/public (Storefront Tracking Config - Excludes secret CAPI token)
  if (pathname === '/api/tracking/public' && req.method === 'GET') {
    const current = readJson(SERVICES_FILE, {});
    const tr = current.tracking || {};
    return sendJson(res, 200, {
      success: true,
      tracking: {
        ga4MeasurementId: tr.ga4MeasurementId || '',
        gtmContainerId: tr.gtmContainerId || '',
        googleAdsId: tr.googleAdsId || '',
        googleAdsConversionLabel: tr.googleAdsConversionLabel || '',
        googleAdsWhatsappLabel: tr.googleAdsWhatsappLabel || '',
        metaPixelId: tr.metaPixelId || '',
        capiEnabled: Boolean(tr.metaPixelId && tr.metaAccessToken),
        customHeadHtml: tr.customHeadHtml || '',
        customBodyHtml: tr.customBodyHtml || ''
      }
    });
  }

  // 4c. POST /api/tracking/capi (Server-Side Meta Conversions API Endpoint)
  if (pathname === '/api/tracking/capi' && req.method === 'POST') {
    try {
      const body = await parseBody(req);
      const current = readJson(SERVICES_FILE, {});
      const clientIp = (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress || '';
      const userAgent = req.headers['user-agent'] || '';

      const result = await dispatchMetaCapiEvent({
        tracking: current.tracking || {},
        eventName: body.eventName || 'Lead',
        eventSourceUrl: body.eventSourceUrl || `https://${req.headers.host || 'temizlikport.com'}`,
        clientIp,
        userAgent,
        customData: body.customData || { currency: 'TRY', value: 0 },
        userData: body.userData || {}
      });

      return sendJson(res, 200, { success: true, capi: result });
    } catch (e) {
      return sendJson(res, 400, { success: false, error: e.message });
    }
  }

  // 5. POST /api/references (Add new corporate reference logo to marquee band)
  if (pathname === '/api/references' && req.method === 'POST') {
    if (!verifyAdmin(req)) {
      return sendJson(res, 401, { success: false, error: 'Yetkisiz erişim. Lütfen yönetici girişi yapın.' });
    }
    try {
      const body = await parseBody(req);
      const name = String(body.name || '').trim();
      if (!name) return sendJson(res, 400, { success: false, error: 'Firma adı zorunludur.' });

      const current = readJson(SERVICES_FILE, {});
      const refs = Array.isArray(current.references) ? current.references : [];

      let finalLogo = String(body.logoUrl || '').trim();
      if (body.logoBase64 && String(body.logoBase64).startsWith('data:image/')) {
        finalLogo = saveBase64Logo(body.logoBase64, 'ref');
      } else if (!finalLogo) {
        finalLogo = buildCorporateSvgLogo(name);
      }

      const newRef = {
        id: 'ref-' + Date.now(),
        name: name.toUpperCase(),
        sector: String(body.sector || 'Kurumsal Müşteri').trim(),
        logoUrl: finalLogo,
        active: true
      };
      refs.push(newRef);
      current.references = refs;
      writeJson(SERVICES_FILE, current);

      return sendJson(res, 201, { success: true, reference: newRef, references: refs });
    } catch (e) {
      return sendJson(res, 400, { success: false, error: e.message });
    }
  }

  // 6. DELETE /api/references/:id
  const refDelMatch = pathname.match(/^\/api\/references\/([a-zA-Z0-9_-]+)$/);
  if (refDelMatch && req.method === 'DELETE') {
    if (!verifyAdmin(req)) {
      return sendJson(res, 401, { success: false, error: 'Yetkisiz erişim. Lütfen yönetici girişi yapın.' });
    }
    const id = refDelMatch[1];
    const current = readJson(SERVICES_FILE, {});
    current.references = (current.references || []).filter(r => r.id !== id);
    writeJson(SERVICES_FILE, current);
    return sendJson(res, 200, { success: true, references: current.references });
  }

  // 7. POST /api/reservation.json (Create Instant Quote Reservation & Medusa LineItem)
  if ((pathname === '/api/reservation.json' || pathname === '/store/carts') && req.method === 'POST') {
    try {
      const body = await parseBody(req);
      const meta = body.metadata || {};
      const list = readJson(RESERVATIONS_FILE, []);
      const newRes = {
        id: 'RES-' + Math.floor(1000 + Math.random() * 9000),
        createdAt: new Date().toISOString(),
        status: 'Yeni Teklif Talebi',
        customerCompany: meta.customer_company || 'Kurumsal Müşteri',
        customerPhone: meta.customer_phone || '-',
        serviceType: meta.service_type || 'Kurumsal Ofis Temizliği',
        medusaVariantId: body.variant_id || 'variant_ofis_standart',
        squareMeters: Number(meta.square_meters || 100),
        roomCount: Number(meta.room_count || 1),
        restroomCount: Number(meta.restroom_count || 1),
        frequency: meta.frequency || 'Tek Seferlik',
        addons: meta.selected_addons || [],
        recommendedStaff: Number(meta.recommended_staff || 1),
        calculatedPriceTL: Number(meta.calculated_price_tl || 2450),
        preferredDate: meta.preferred_date || ''
      };
      list.unshift(newRes);
      writeJson(RESERVATIONS_FILE, list);

      // Automatically trigger Server-Side Meta CAPI Lead event if configured
      const storeConfig = readJson(SERVICES_FILE, {});
      const clientIp = (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress || '';
      const userAgent = req.headers['user-agent'] || '';
      dispatchMetaCapiEvent({
        tracking: storeConfig.tracking || {},
        eventName: 'Lead',
        eventSourceUrl: `https://${req.headers.host || 'temizlikport.com'}/#fiyat-hesapla`,
        clientIp,
        userAgent,
        customData: {
          currency: 'TRY',
          value: newRes.calculatedPriceTL,
          content_name: newRes.serviceType,
          content_category: `${newRes.squareMeters} m2 - ${newRes.frequency}`
        },
        userData: {
          phone: newRes.customerPhone,
          company: newRes.customerCompany
        }
      }).catch(() => {});

      return sendJson(res, 201, {
        success: true,
        reservationId: newRes.id,
        cart: { id: 'cart_' + newRes.id, item: newRes }
      });
    } catch (e) {
      return sendJson(res, 400, { success: false, error: e.message });
    }
  }

  // 8. GET /api/reservations (Protected Admin Endpoint)
  if (pathname === '/api/reservations' && req.method === 'GET') {
    if (!verifyAdmin(req)) {
      return sendJson(res, 401, { success: false, error: 'Yetkisiz erişim. Lütfen yönetici girişi yapın.' });
    }
    const reservations = readJson(RESERVATIONS_FILE, []);
    return sendJson(res, 200, { success: true, reservations });
  }

  // 8B. MARKETING & VERIFICATION API (EntegreShop v5.2.1 12-Module)
  if (pathname === '/api/settings/marketing' && req.method === 'GET') {
    if (!verifyAdmin(req)) {
      return sendJson(res, 401, { success: false, error: 'Yetkisiz erişim.' });
    }
    return sendJson(res, 200, { success: true, marketing: readMarketingSettings() });
  }

  if (pathname === '/api/settings/marketing' && (req.method === 'PUT' || req.method === 'POST')) {
    if (!verifyAdmin(req)) {
      return sendJson(res, 401, { success: false, error: 'Yetkisiz erişim.' });
    }
    try {
      const body = await parseBody(req);
      const next = body.marketing || body;
      next.updatedAt = new Date().toISOString();
      writeJson(MARKETING_FILE, next);
      // Sync with services.json tracking object
      const cfg = readJson(SERVICES_FILE, {});
      cfg.tracking = {
        ...(cfg.tracking || {}),
        ga4MeasurementId: next.googleAnalytics?.measurementId || '',
        gtmContainerId: next.gtm?.containerId || '',
        googleAdsId: next.googleAds?.conversionId || '',
        googleAdsConversionLabel: next.googleAds?.purchaseLabel || '',
        googleAdsWhatsappLabel: next.googleAds?.whatsappLabel || '',
        metaPixelId: next.facebookPixel?.pixelId || '',
        metaAccessToken: next.facebookPixel?.capiAccessToken || '',
        metaTestEventCode: next.facebookPixel?.testEventCode || '',
        customHeadHtml: next.scripts?.head || '',
        customBodyHtml: next.scripts?.bodyEnd || ''
      };
      writeJson(SERVICES_FILE, cfg);
      return sendJson(res, 200, { success: true, message: 'Pazarlama ve doğrulama ayarları kaydedildi.', marketing: next });
    } catch (e) {
      return sendJson(res, 400, { success: false, error: e.message });
    }
  }

  // 8C. SEO ROBOTS.TXT, LLMS.TXT & IMAGE SITEMAP.XML (temizlikport.com)
  function sendCompressedHtml(htmlStr, statusCode = 200) {
    const buf = Buffer.from(htmlStr, 'utf8');
    const acceptEnc = req.headers['accept-encoding'] || '';
    const hdrs = {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'public, max-age=120, stale-while-revalidate=600',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'Vary': 'Accept-Encoding'
    };
    if (/\bgzip\b/.test(acceptEnc)) {
      const gz = zlib.gzipSync(buf);
      res.writeHead(statusCode, { ...hdrs, 'Content-Encoding': 'gzip', 'Content-Length': gz.length });
      res.end(gz);
    } else {
      res.writeHead(statusCode, { ...hdrs, 'Content-Length': buf.length });
      res.end(buf);
    }
  }

  if (pathname === '/robots.txt') {
    const mkt = readMarketingSettings();
    const body = (mkt.robotsTxt && mkt.robotsTxt.enabled !== false && mkt.robotsTxt.content)
      ? mkt.robotsTxt.content
      : DEFAULT_MARKETING.robotsTxt.content;
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    return res.end(body);
  }

  if (pathname === '/llms.txt') {
    const mkt = readMarketingSettings();
    if (mkt.llmsTxt && mkt.llmsTxt.enabled === false) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('LLMs.txt disabled');
    }
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
    return res.end(mkt.llmsTxt?.content || DEFAULT_MARKETING.llmsTxt.content);
  }

  if (pathname === '/sitemap.xml') {
    const cfg = readJson(SERVICES_FILE, {});
    const services = Array.isArray(cfg.services) ? cfg.services : [];
    const now = new Date().toISOString();
    const escXml = (v) => String(v || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const entries = [
      `  <url>\n    <loc>https://temizlikport.com/</loc>\n    <lastmod>${now}</lastmod>\n    <changefreq>daily</changefreq>\n    <priority>1.0</priority>\n    <image:image><image:loc>https://temizlikport.com/images/temizlikport-icon.png</image:loc><image:title>TemizlikPort Kurumsal Temizlik Hizmetleri</image:title></image:image>\n  </url>`,
      `  <url>\n    <loc>https://temizlikport.com/blog</loc>\n    <lastmod>${now}</lastmod>\n    <changefreq>daily</changefreq>\n    <priority>0.9</priority>\n  </url>`,
      ...services.map(s =>
        `  <url>\n    <loc>https://temizlikport.com/hizmet/${encodeURIComponent(s.handle || s.code)}</loc>\n    <lastmod>${now}</lastmod>\n    <changefreq>weekly</changefreq>\n    <priority>0.9</priority>\n  </url>`
      ),
      ...BLOG_POSTS.map(p =>
        `  <url>\n    <loc>https://temizlikport.com/blog/${p.slug}</loc>\n    <lastmod>${p.publishedAt || now.slice(0, 10)}</lastmod>\n    <changefreq>weekly</changefreq>\n    <priority>0.85</priority>\n    <image:image><image:loc>${escXml(p.image)}</image:loc><image:title>${escXml(p.imageAlt || p.title)}</image:title></image:image>\n  </url>`
      )
    ];
    const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">\n${entries.join('\n')}\n</urlset>`;
    const acceptEnc = req.headers['accept-encoding'] || '';
    if (/\bgzip\b/.test(acceptEnc)) {
      const gz = zlib.gzipSync(Buffer.from(xml, 'utf8'));
      res.writeHead(200, { 'Content-Type': 'application/xml; charset=utf-8', 'Content-Encoding': 'gzip', 'Cache-Control': 'public, max-age=1800', 'Vary': 'Accept-Encoding' });
      return res.end(gz);
    }
    res.writeHead(200, { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=1800' });
    return res.end(xml);
  }

  // ROOT VERIFICATION FILES (e.g. /google12345.html, /ads.txt)
  {
    const mkt = readMarketingSettings();
    const vfs = Array.isArray(mkt.verificationFiles) ? mkt.verificationFiles : [];
    const reqClean = pathname.replace(/^\/+/, '');
    const matchedVf = vfs.find(f => String(f.fileName || '').replace(/^\/+/, '') === reqClean);
    if (matchedVf) {
      const vfExt = path.extname(matchedVf.fileName || '').toLowerCase();
      const vfMime = MIME_TYPES[vfExt] || 'text/plain; charset=utf-8';
      res.writeHead(200, { 'Content-Type': vfMime, 'Cache-Control': 'no-store' });
      return res.end(String(matchedVf.content || ''));
    }
  }

  function renderTpBlogShell({ title, metaDesc, keywords, canonical, ogImage, jsonLdGraph, bodyContent }) {
    const esc = (v) => String(v || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const mktInj = buildMarketingInjections(readMarketingSettings());
    const jsonLd = JSON.stringify({ '@context': 'https://schema.org', '@graph': jsonLdGraph }).replace(/<\/script/gi, '<\\/script');
    return `<!DOCTYPE html>
<html lang="tr" class="scroll-smooth">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${esc(title)}</title>
  <meta name="description" content="${esc(metaDesc)}">
  <meta name="keywords" content="${esc(keywords)}">
  <meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1">
  <link rel="canonical" href="${esc(canonical)}">
  <link rel="icon" type="image/png" href="/images/temizlikport-icon.png">
  <meta property="og:type" content="article">
  <meta property="og:locale" content="tr_TR">
  <meta property="og:site_name" content="TemizlikPort">
  <meta property="og:url" content="${esc(canonical)}">
  <meta property="og:title" content="${esc(title)}">
  <meta property="og:description" content="${esc(metaDesc)}">
  <meta property="og:image" content="${esc(ogImage)}">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${esc(title)}">
  <meta name="twitter:description" content="${esc(metaDesc)}">
  <meta name="twitter:image" content="${esc(ogImage)}">
  <script src="https://cdn.tailwindcss.com"></script>
  <script type="application/ld+json">${jsonLd}</script>
  ${mktInj.headHtml || ''}
</head>
<body class="bg-slate-50 text-slate-800 antialiased">
  ${mktInj.bodyStartHtml || ''}
  <header class="bg-white/95 backdrop-blur border-b border-slate-200 sticky top-0 z-40">
    <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
      <a href="/" class="flex items-center gap-2.5 font-extrabold text-slate-900">
        <img src="/images/temizlikport-icon.png" alt="TemizlikPort" class="h-9 w-auto object-contain">
        <span class="text-base sm:text-lg tracking-tight">TEMİZLİK<span class="text-sky-600">PORT</span></span>
      </a>
      <nav class="flex items-center gap-4 text-xs sm:text-sm font-bold text-slate-700">
        <a href="/" class="hover:text-sky-600">Ana Sayfa</a>
        <a href="/hizmet/kurumsal-ofis-temizligi" class="hover:text-sky-600 hidden sm:inline">Ofis Temizliği</a>
        <a href="/hizmet/insaat-sonrasi-temizlik" class="hover:text-sky-600 hidden md:inline">İnşaat Sonrası</a>
        <a href="/blog" class="text-sky-600">SEO Blog</a>
        <a href="/#fiyat-hesapla" class="px-3.5 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-extrabold transition">Online Fiyat Hesapla</a>
      </nav>
    </div>
  </header>
  <main class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10">${bodyContent}</main>
  <footer class="bg-slate-950 text-slate-400 py-8 mt-12 text-xs">
    <div class="max-w-7xl mx-auto px-4 flex flex-col sm:flex-row items-center justify-between gap-3">
      <span>© 2026 <strong class="text-white">TemizlikPort Kurumsal Hizmetler A.Ş.</strong> — İSG Belgeli &amp; 1.000.000 ₺ Sigortalı Temizlik</span>
      <div class="flex flex-wrap items-center gap-4 font-semibold">
        <a href="/" class="hover:text-white">Ana Sayfa</a>
        <a href="/blog" class="hover:text-white">Blog</a>
        <a href="/sitemap.xml" class="hover:text-white">Site Haritası</a>
      </div>
    </div>
  </footer>
  ${mktInj.bodyEndHtml || ''}
</body>
</html>`;
  }

  // SSR BLOG INDEX (/blog)
  if (pathname === '/blog' || pathname === '/blog/') {
    const esc = (v) => String(v || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const cards = BLOG_POSTS.map(p => `
      <article class="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-xs hover:shadow-lg hover:border-sky-300 transition flex flex-col">
        <a href="/blog/${p.slug}" class="block relative aspect-[16/10] bg-slate-100 overflow-hidden">
          <img src="${esc(p.image)}" alt="${esc(p.imageAlt)}" loading="lazy" class="w-full h-full object-cover hover:scale-105 transition duration-500" />
          <span class="absolute top-3 left-3 px-2.5 py-1 rounded-full bg-slate-900/85 text-white text-[10px] font-bold">${esc(p.category)}</span>
        </a>
        <div class="p-5 flex-1 flex flex-col justify-between space-y-3">
          <div class="space-y-2">
            <div class="flex flex-wrap gap-1.5">${p.keywords.slice(0, 3).map(kw => `<a href="${esc(p.serviceUrl)}" class="px-2 py-0.5 rounded bg-sky-50 text-sky-700 text-[10px] font-bold">#${esc(kw)}</a>`).join('')}</div>
            <h2 class="text-base font-extrabold text-slate-900 leading-snug"><a href="/blog/${p.slug}" class="hover:text-sky-700">${esc(p.title)}</a></h2>
            <p class="text-xs text-slate-600 leading-relaxed">${esc(p.excerpt)}</p>
          </div>
          <div class="pt-3 border-t border-slate-100 flex items-center justify-between text-xs font-bold">
            <a href="/blog/${p.slug}" class="text-sky-600 hover:underline">Yazıyı Oku →</a>
            <a href="${esc(p.serviceUrl)}" class="text-emerald-600 hover:underline">${esc(p.serviceLabel)} ↗</a>
          </div>
        </div>
      </article>
    `).join('');

    const html = renderTpBlogShell({
      title: 'TemizlikPort SEO Blog | Kurumsal Ofis, İnşaat Sonrası, Dış Cephe & Fabrika Temizliği Rehberleri',
      metaDesc: 'Kurumsal ofis temizliği, inşaat sonrası temizlik fiyatları, IRATA dış cephe cam temizliği, fabrika epoksi zemin yıkama ve ULV dezenfeksiyon rehberleri.',
      keywords: BLOG_POSTS.flatMap(p => p.keywords).join(', '),
      canonical: 'https://temizlikport.com/blog',
      ogImage: BLOG_POSTS[0].image,
      jsonLdGraph: [
        { '@type': 'CollectionPage', name: 'TemizlikPort Kurumsal Temizlik Blogu', url: 'https://temizlikport.com/blog' },
        { '@type': 'BreadcrumbList', itemListElement: [{ '@type': 'ListItem', position: 1, name: 'Ana Sayfa', item: 'https://temizlikport.com/' }, { '@type': 'ListItem', position: 2, name: 'Blog', item: 'https://temizlikport.com/blog' }] },
        { '@type': 'ItemList', itemListElement: BLOG_POSTS.map((p, i) => ({ '@type': 'ListItem', position: i + 1, name: p.title, url: `https://temizlikport.com/blog/${p.slug}` })) }
      ],
      bodyContent: `
        <div class="max-w-3xl mb-10 space-y-3">
          <span class="inline-flex px-3 py-1 rounded-full bg-sky-50 text-sky-700 text-xs font-extrabold uppercase tracking-wider">TemizlikPort Akademi &amp; SEO Blog</span>
          <h1 class="text-3xl sm:text-4xl font-black text-slate-900 tracking-tight">Kurumsal Hijyen, İSG &amp; Profesyonel Temizlik Rehberleri</h1>
          <p class="text-sm sm:text-base text-slate-600 leading-relaxed">Ofis, plaza, inşaat sonrası, dış cephe cam ve endüstriyel fabrika temizliğinde doğru planlama, fiyatlandırma ve hijyen standartları.</p>
        </div>
        <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">${cards}</div>`
    });
    return sendCompressedHtml(html, 200);
  }

  // SSR SINGLE BLOG POST (/blog/:slug)
  if (pathname.startsWith('/blog/')) {
    const slug = decodeURIComponent(pathname.replace(/^\/blog\//, '').replace(/\/+$/, '')).trim();
    const post = BLOG_POSTS.find(p => p.slug === slug);
    if (post) {
      const esc = (v) => String(v || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      const related = BLOG_POSTS.filter(p => p.slug !== post.slug).slice(0, 3);
      const sectionsHtml = (post.sections || []).map(sec => `
        <section class="space-y-3">
          <h2 class="text-xl sm:text-2xl font-extrabold text-slate-900">${sec.h2}</h2>
          ${sec.p ? `<p class="text-sm sm:text-base text-slate-700 leading-relaxed">${sec.p}</p>` : ''}
          ${sec.bullets ? `<ul class="space-y-2.5 pl-1">${sec.bullets.map(b => `<li class="flex items-start gap-2.5 text-sm text-slate-700 leading-relaxed"><span class="text-emerald-600 font-extrabold mt-0.5">✓</span><span>${b}</span></li>`).join('')}</ul>` : ''}
        </section>`).join('');
      const faqHtml = (post.faqs || []).length ? `
        <section class="bg-slate-50 rounded-2xl border border-slate-200 p-6 space-y-3">
          <h2 class="text-lg font-extrabold text-slate-900">Sıkça Sorulan Sorular</h2>
          <div class="divide-y divide-slate-200">${post.faqs.map(f => `<details class="py-2.5" open><summary class="font-bold text-sm text-slate-900 cursor-pointer">${esc(f.q)}</summary><p class="text-xs sm:text-sm text-slate-600 mt-1.5 leading-relaxed">${esc(f.a)}</p></details>`).join('')}</div>
        </section>` : '';

      const jsonLdGraph = [
        {
          '@type': 'BlogPosting',
          headline: post.title,
          description: post.metaDesc,
          image: [post.image],
          datePublished: post.publishedAt,
          dateModified: post.publishedAt,
          inLanguage: 'tr-TR',
          keywords: post.keywords.join(', '),
          author: { '@type': 'Organization', name: 'TemizlikPort Kurumsal Hizmetler A.Ş.', url: 'https://temizlikport.com/' },
          publisher: { '@type': 'Organization', name: 'TemizlikPort', logo: { '@type': 'ImageObject', url: 'https://temizlikport.com/images/temizlikport-icon.png' } },
          mainEntityOfPage: { '@type': 'WebPage', '@id': `https://temizlikport.com/blog/${post.slug}` }
        },
        {
          '@type': 'BreadcrumbList',
          itemListElement: [
            { '@type': 'ListItem', position: 1, name: 'Ana Sayfa', item: 'https://temizlikport.com/' },
            { '@type': 'ListItem', position: 2, name: 'Blog', item: 'https://temizlikport.com/blog' },
            { '@type': 'ListItem', position: 3, name: post.title, item: `https://temizlikport.com/blog/${post.slug}` }
          ]
        }
      ];
      if (post.faqs?.length) {
        jsonLdGraph.push({ '@type': 'FAQPage', mainEntity: post.faqs.map(f => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })) });
      }

      const html = renderTpBlogShell({
        title: post.metaTitle,
        metaDesc: post.metaDesc,
        keywords: post.keywords.join(', '),
        canonical: `https://temizlikport.com/blog/${post.slug}`,
        ogImage: post.image,
        jsonLdGraph,
        bodyContent: `
          <nav class="text-xs font-semibold text-slate-500 mb-6 flex flex-wrap items-center gap-2">
            <a href="/" class="hover:text-sky-600">Ana Sayfa</a> <span>›</span>
            <a href="/blog" class="hover:text-sky-600">SEO Blog</a> <span>›</span>
            <span class="text-slate-900">${esc(post.category)}</span>
          </nav>
          <article class="max-w-4xl mx-auto bg-white rounded-3xl border border-slate-200 overflow-hidden shadow-sm">
            <img src="${esc(post.image)}" alt="${esc(post.imageAlt)}" class="w-full max-h-[420px] object-cover" />
            <div class="p-6 sm:p-10 space-y-7">
              <div class="space-y-3">
                <div class="flex flex-wrap items-center gap-2 text-xs font-bold">
                  <span class="px-3 py-1 rounded-full bg-sky-50 text-sky-700">${esc(post.category)}</span>
                  <span class="text-slate-400">•</span><span class="text-slate-500">${esc(post.readTime)}</span>
                  <span class="text-slate-400">•</span><span class="text-slate-500">${esc(post.publishedAt)}</span>
                </div>
                <h1 class="text-2xl sm:text-4xl font-black text-slate-900 leading-tight">${esc(post.title)}</h1>
                <p class="text-sm sm:text-base text-slate-600 leading-relaxed">${esc(post.excerpt)}</p>
                <div class="flex flex-wrap gap-2 pt-1">${post.keywords.map(kw => `<a href="${esc(post.serviceUrl)}" class="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-sky-50 text-slate-700 hover:text-sky-700 text-xs font-bold transition">#${esc(kw)}</a>`).join('')}</div>
              </div>
              <div class="space-y-6">${sectionsHtml}</div>
              ${faqHtml}
              <div class="p-6 rounded-2xl bg-gradient-to-r from-slate-900 to-sky-950 text-white flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                <div class="space-y-1">
                  <div class="text-base font-extrabold">${esc(post.serviceLabel)}</div>
                  <p class="text-xs text-slate-300">İSG belgeli, 1.000.000 ₺ Allianz sigortalı kurumsal temizlik ekibimizden 10 saniyede online teklif alın.</p>
                </div>
                <div class="flex flex-wrap gap-2 shrink-0">
                  <a href="${esc(post.serviceUrl)}" class="px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-extrabold transition">Hizmeti İncele →</a>
                  <a href="/#fiyat-hesapla" class="px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold transition">m² Fiyat Hesapla</a>
                </div>
              </div>
            </div>
          </article>
          <section class="max-w-6xl mx-auto mt-12 space-y-5">
            <h2 class="text-xl font-extrabold text-slate-900">İlgili Kurumsal Temizlik Rehberleri</h2>
            <div class="grid grid-cols-1 md:grid-cols-3 gap-5">
              ${related.map(r => `<a href="/blog/${r.slug}" class="bg-white rounded-2xl border border-slate-200 overflow-hidden hover:border-sky-300 hover:shadow-md transition block"><img src="${esc(r.image)}" alt="${esc(r.imageAlt)}" loading="lazy" class="w-full h-40 object-cover" /><div class="p-4 space-y-1.5"><div class="text-[10px] font-bold text-sky-600 uppercase">${esc(r.category)}</div><div class="text-sm font-extrabold text-slate-900 leading-snug">${esc(r.title)}</div></div></a>`).join('')}
            </div>
          </section>`
      });
      return sendCompressedHtml(html, 200);
    }
  }

  // 9. SSR STOREFRONT (/, /index.html, /hizmet/:handle) & Static Routing
  if (pathname === '/' || pathname === '/index.html' || pathname.startsWith('/hizmet/')) {
    const cfg = readJson(SERVICES_FILE, {});
    const services = Array.isArray(cfg.services) ? cfg.services : [];
    const settings = cfg.settings || {};
    let targetSrv = null;
    if (pathname.startsWith('/hizmet/')) {
      const h = decodeURIComponent(pathname.replace(/^\/hizmet\//, '').replace(/\/+$/, '')).trim();
      targetSrv = services.find(s => s.handle === h || s.code === h) || null;
    }

    const escAttr = (v) => String(v || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const canonical = targetSrv ? `https://temizlikport.com/hizmet/${encodeURIComponent(targetSrv.handle)}` : 'https://temizlikport.com/';
    const pageTitle = targetSrv
      ? `${targetSrv.title} | ${Number(targetSrv.basePriceTL || 2450).toLocaleString('tr-TR')} TL'den Başlayan Fiyatlar — TemizlikPort`
      : 'TemizlikPort | Kurumsal Ofis, İnşaat Sonrası, Dış Cephe & Fabrika Temizliği — Online m² Fiyat Hesapla';
    const pageDesc = targetSrv
      ? `${targetSrv.title}: ${targetSrv.description} Online m² fiyat hesaplama, İSG belgeli kadro ve 1.000.000 TL Allianz hasar güvencesi.`
      : 'TemizlikPort Kurumsal Hizmetler A.Ş. — Ofis & plaza temizliği, inşaat sonrası ince detay, IRATA dış cephe cam ve fabrika zemin temizliği. 10 saniyede online m² fiyat hesaplayın.';
    const ogImg = 'https://temizlikport.com/images/temizlikport-icon.png';
    const keywords = [
      'temizlikport', 'kurumsal temizlik şirketi', 'ofis temizliği', 'plaza temizliği', 'inşaat sonrası temizlik',
      'dış cephe cam temizliği', 'fabrika temizliği', 'depo zemin temizliği', 'ulv dezenfeksiyon', 'temizlik fiyat hesaplama'
    ].join(', ');

    const graph = [
      {
        '@type': 'LocalBusiness',
        '@id': 'https://temizlikport.com/#organization',
        name: settings.companyName || 'TemizlikPort Kurumsal Hizmetler A.Ş.',
        url: 'https://temizlikport.com/',
        logo: ogImg,
        image: ogImg,
        telephone: settings.phone || '+90 506 886 07 67',
        email: settings.email || 'kurumsal@temizlikport.com',
        priceRange: '₺₺',
        areaServed: { '@type': 'Country', name: 'Türkiye' },
        aggregateRating: { '@type': 'AggregateRating', ratingValue: '4.9', reviewCount: '186', bestRating: '5', worstRating: '1' }
      },
      { '@type': 'WebSite', '@id': 'https://temizlikport.com/#website', url: 'https://temizlikport.com/', name: 'TemizlikPort', inLanguage: 'tr-TR' },
      {
        '@type': 'BreadcrumbList',
        itemListElement: targetSrv
          ? [{ '@type': 'ListItem', position: 1, name: 'Ana Sayfa', item: 'https://temizlikport.com/' }, { '@type': 'ListItem', position: 2, name: targetSrv.title, item: canonical }]
          : [{ '@type': 'ListItem', position: 1, name: 'Ana Sayfa', item: 'https://temizlikport.com/' }]
      },
      {
        '@type': 'OfferCatalog',
        name: 'TemizlikPort Kurumsal Temizlik Hizmetleri',
        itemListElement: services.map((s, idx) => ({
          '@type': 'Offer',
          position: idx + 1,
          priceCurrency: 'TRY',
          price: String(s.basePriceTL || 2450),
          availability: 'https://schema.org/InStock',
          itemOffered: {
            '@type': 'Service',
            name: s.title,
            description: s.description,
            url: `https://temizlikport.com/hizmet/${encodeURIComponent(s.handle || s.code)}`,
            provider: { '@id': 'https://temizlikport.com/#organization' }
          }
        }))
      },
      {
        '@type': 'FAQPage',
        mainEntity: [
          { '@type': 'Question', name: 'TemizlikPort ekipleri İSG belgeli ve sigortalı mı?', acceptedAnswer: { '@type': 'Answer', text: 'Evet. Tüm personellerimiz SGK\'lı, İSG sertifikalı, adli sicil kontrollü olup operasyonlarımız 1.000.000 TL Allianz İşyeri Hasar Sigortası kapsamındadır.' } },
          { '@type': 'Question', name: 'Online m² hesaplama motorundan net fiyat alabilir miyim?', acceptedAnswer: { '@type': 'Answer', text: 'Evet. Hizmet türünü, m², oda/WC sayısını ve periyodu seçerek 10 saniyede önerilen personel sayısını ve şeffaf teklif tutarını görebilirsiniz.' } },
          { '@type': 'Question', name: 'Ekipman ve temizlik kimyasalları fiyata dahil mi?', acceptedAnswer: { '@type': 'Answer', text: 'Evet. Endüstriyel vakum makineleri, buharlı cihazlar, saf su sistemleri ve ekolojik dezenfektanlar TemizlikPort tarafından sağlanır.' } }
        ]
      }
    ];

    const jsonLd = JSON.stringify({ '@context': 'https://schema.org', '@graph': graph }).replace(/<\/script/gi, '<\\/script');
    const mktInj = buildMarketingInjections(readMarketingSettings());
    const extraHead = [
      `<meta name="keywords" content="${escAttr(keywords)}">`,
      `<meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1">`,
      `<link rel="canonical" href="${escAttr(canonical)}">`,
      `<meta property="og:type" content="website">`,
      `<meta property="og:locale" content="tr_TR">`,
      `<meta property="og:site_name" content="TemizlikPort">`,
      `<meta property="og:url" content="${escAttr(canonical)}">`,
      `<meta property="og:title" content="${escAttr(pageTitle)}">`,
      `<meta property="og:description" content="${escAttr(pageDesc)}">`,
      `<meta property="og:image" content="${ogImg}">`,
      `<meta name="twitter:card" content="summary_large_image">`,
      `<meta name="twitter:title" content="${escAttr(pageTitle)}">`,
      `<meta name="twitter:description" content="${escAttr(pageDesc)}">`,
      `<meta name="twitter:image" content="${ogImg}">`,
      `<script type="application/ld+json">${jsonLd}</script>`,
      targetSrv ? `<script>window.addEventListener('DOMContentLoaded',function(){var el=document.getElementById('fiyat-hesapla');if(el){setTimeout(function(){el.scrollIntoView({behavior:'smooth'});},250);}});</script>` : '',
      mktInj.headHtml
    ].filter(Boolean).join('\n  ');

    const blogCardsHtml = BLOG_POSTS.map(p => `
      <article class="group bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-xs hover:shadow-lg hover:border-sky-300 transition flex flex-col">
        <a href="/blog/${p.slug}" class="block relative aspect-[16/10] bg-slate-100 overflow-hidden">
          <img src="${escAttr(p.image)}" alt="${escAttr(p.imageAlt)}" loading="lazy" class="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500" />
          <span class="absolute top-3 left-3 px-2.5 py-1 rounded-full bg-slate-900/85 text-white text-[10px] font-bold">${escAttr(p.category)}</span>
          <span class="absolute bottom-2.5 right-2.5 px-2 py-0.5 rounded bg-white/95 text-slate-700 text-[10px] font-mono font-bold">${escAttr(p.readTime)}</span>
        </a>
        <div class="p-5 flex-1 flex flex-col justify-between space-y-3">
          <div class="space-y-2">
            <div class="flex flex-wrap gap-1.5">${p.keywords.slice(0, 3).map(kw => `<a href="${escAttr(p.serviceUrl)}" class="px-2 py-0.5 rounded bg-sky-50 text-sky-700 text-[10px] font-bold hover:bg-sky-100 transition">#${escAttr(kw)}</a>`).join('')}</div>
            <h3 class="text-sm sm:text-[15px] font-extrabold text-slate-900 leading-snug group-hover:text-sky-700 transition"><a href="/blog/${p.slug}">${escAttr(p.title)}</a></h3>
            <p class="text-xs text-slate-600 leading-relaxed line-clamp-3">${escAttr(p.excerpt)}</p>
          </div>
          <div class="pt-3 border-t border-slate-100 flex items-center justify-between text-xs font-bold">
            <a href="/blog/${p.slug}" class="text-sky-600 hover:text-sky-800">Yazıyı Oku →</a>
            <a href="${escAttr(p.serviceUrl)}" class="text-emerald-600 hover:text-emerald-800 text-[11px]">${escAttr(p.serviceLabel)} ↗</a>
          </div>
        </div>
      </article>`).join('\n');

    const serviceLinksHtml = services.map(s =>
      `<a href="/hizmet/${encodeURIComponent(s.handle || s.code)}" class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-sky-50 hover:text-sky-700 border border-slate-200 text-xs font-bold text-slate-800 transition">${escAttr(s.title)} · <span class="font-mono text-emerald-600">${Number(s.basePriceTL || 0).toLocaleString('tr-TR')} ₺+</span></a>`
    ).join(' ');

    fs.readFile(path.join(PUBLIC_DIR, 'index.html'), 'utf8', (err, rawHtml) => {
      if (err) { res.writeHead(404); return res.end('404 Not Found'); }
      let html = rawHtml;
      html = html.replace(/<title>[\s\S]*?<\/title>/i, `<title>${escAttr(pageTitle)}</title>`);
      if (/<meta name="description"/i.test(html)) {
        html = html.replace(/<meta name="description" content="[^"]*"\s*\/?>/i, `<meta name="description" content="${escAttr(pageDesc)}">`);
      } else {
        html = html.replace('</head>', `  <meta name="description" content="${escAttr(pageDesc)}">\n</head>`);
      }
      html = html.replace('<!-- SSR_BLOG_CARDS -->', blogCardsHtml);
      html = html.replace('<!-- SSR_SERVICE_LINKS -->', serviceLinksHtml);
      html = html.replace('</head>', `  ${extraHead}\n</head>`);
      if (mktInj.bodyStartHtml) html = html.replace(/<body([^>]*)>/i, `<body$1>\n  ${mktInj.bodyStartHtml}`);
      if (mktInj.bodyEndHtml) html = html.replace('</body>', `  ${mktInj.bodyEndHtml}\n</body>`);
      sendCompressedHtml(html, 200);
    });
    return;
  }

  let filePath = path.join(PUBLIC_DIR, 'index.html');
  if (pathname === '/admin' || pathname === '/admin.html') {
    filePath = path.join(PUBLIC_DIR, 'admin.html');
  } else {
    const safePath = path.normalize(pathname).replace(/^(\.\.[\/\\])+/, '');
    const candidate = path.join(PUBLIC_DIR, safePath);
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      filePath = candidate;
    }
  }

  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'text/html; charset=utf-8';
  fs.readFile(filePath, (err, content) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      return res.end('404 Not Found');
    }
    const isMedia = ['.png', '.jpg', '.jpeg', '.webp', '.svg'].includes(ext);
    res.writeHead(200, {
      'Content-Type': contentType,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': isMedia ? 'public, max-age=2592000, immutable' : 'no-store'
    });
    res.end(content);
  });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`===================================================`);
  console.log(`🚀 TEMİZLİKPORT (Astro SSR + MedusaJS) Live!`);
  console.log(`📡 Storefront : http://localhost:${PORT}`);
  console.log(`⚙️  Admin Panel: http://localhost:${PORT}/admin`);
  console.log(`🛒 Medusa API : http://localhost:${PORT}/store/products`);
  console.log(`===================================================`);
});
