// ================================================================
// sw.js - مطعم أيمن (النسخة المحدّثة)
// Cache + Web Push في ملف واحد
// يدعم: تحديث حالة الطلب + وقت التسليم المتوقع
// ================================================================

const CACHE  = 'ayman-v3';
const ASSETS = [
  './',
  './index.html',
  './icon-512.png',
  'https://fonts.googleapis.com/css2?family=Cairo:wght@300;400;600;700;900&display=swap'
];

// ── Install ──────────────────────────────────────────────────────
self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(CACHE).then(c => c.addAll(ASSETS).catch(() => {}))
  );
  self.skipWaiting();
});

// ── Activate ─────────────────────────────────────────────────────
self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))
    )
  );
  self.clients.claim();
});

// ── Fetch (Cache-first) ──────────────────────────────────────────
self.addEventListener('fetch', e => {
  if (
    e.request.url.includes('firebase') ||
    e.request.url.includes('workers.dev') ||
    e.request.url.includes('firebaseio')
  ) return;

  e.respondWith(
    fetch(e.request)
      .then(r => {
        const clone = r.clone();
        caches.open(CACHE).then(c => c.put(e.request, clone));
        return r;
      })
      .catch(() => caches.match(e.request))
  );
});

// ── Push Notification ────────────────────────────────────────────
self.addEventListener('push', e => {
  let data = {};
  try {
    data = e.data ? e.data.json() : {};
  } catch {
    data = {
      title: 'مطعم أيمن',
      body:  e.data ? e.data.text() : 'إشعار جديد'
    };
  }

  const type    = data.type || 'notification';
  const title   = data.title || 'مطعم أيمن 🍽️';

  // أيقونات مختلفة حسب نوع الإشعار
  const icons = {
    'status_update':  '📦',
    'delivery_time':  '⏱️',
    'new_order':      '🔔',
    'delivery_assigned': '🛵',
    'cancelled':      '❌',
    'test':           '🧪',
  };

  // ألوان مختلفة حسب الحالة
  const tags = {
    'new_order':      'ayman-new-order',
    'status_update':  `ayman-status-${data.orderId || Date.now()}`,
    'delivery_time':  `ayman-eta-${data.orderId   || Date.now()}`,
    'cancelled':      `ayman-cancel-${data.orderId || Date.now()}`,
  };

  const options = {
    body:    data.body || '',
    icon:    data.icon || '/icon-512.png',
    badge:   '/icon-512.png',
    tag:     tags[type] || `ayman-${Date.now()}`,
    data: {
      url:           data.url      || '/',
      orderId:       data.orderId  || '',
      type,
      estimatedTime: data.estimatedTime || null,
      timestamp:     data.timestamp || new Date().toISOString(),
    },
    vibrate: getVibrationPattern(type),
    dir:     'rtl',
    lang:    'ar',
    requireInteraction: type === 'new_order', // الطلب الجديد يحتاج تدخل يدوي
    silent:  false,
    // Actions (أزرار داخل الإشعار) — مدعومة في Android
    actions: getActions(type),
  };

  // إشعار وقت التسليم: أضف الوقت في الجسم
  if (type === 'delivery_time' && data.estimatedTime) {
    const formatted = new Date(data.estimatedTime).toLocaleString('ar-EG', {
      hour:   '2-digit',
      minute: '2-digit',
      hour12: true,
    });
    options.body = `${data.body || ''}\n🕐 الوقت المتوقع: ${formatted}`;
  }

  e.waitUntil(self.registration.showNotification(title, options));
});

// ── Vibration patterns ───────────────────────────────────────────
function getVibrationPattern(type) {
  switch (type) {
    case 'new_order':         return [300, 100, 300, 100, 300]; // طويل للطلب الجديد
    case 'delivery_time':     return [200, 100, 200];
    case 'status_update':     return [200, 100, 200];
    case 'cancelled':         return [500];
    default:                  return [200];
  }
}

// ── Action buttons per type ──────────────────────────────────────
function getActions(type) {
  switch (type) {
    case 'new_order':
      return [
        { action: 'view',   title: '👀 عرض الطلب' },
        { action: 'dismiss', title: '✕ تجاهل' },
      ];
    case 'status_update':
    case 'delivery_time':
      return [
        { action: 'view', title: '📋 تفاصيل الطلب' },
      ];
    default:
      return [];
  }
}

// ── Notification Click ───────────────────────────────────────────
self.addEventListener('notificationclick', e => {
  e.notification.close();

  const { url, orderId, type } = e.notification.data || {};
  const action = e.action;

  // إذا ضغط على "تجاهل"
  if (action === 'dismiss') return;

  // رابط الفتح
  let targetUrl = url || '/';
  if (orderId && type === 'status_update') {
    targetUrl = `/?order=${orderId}`;
  }

  e.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
      // لو التطبيق مفتوح بالفعل، ركّز عليه
      for (const client of list) {
        if ('focus' in client) {
          client.postMessage({
            type:    'NOTIFICATION_CLICKED',
            orderId: orderId || null,
            notifType: type || null,
          });
          return client.focus();
        }
      }
      // لو مش مفتوح، افتحه
      if (clients.openWindow) return clients.openWindow(targetUrl);
    })
  );
});

// ── Push Subscription Change ─────────────────────────────────────
// لما تتجدد الـ subscription تلقائياً
self.addEventListener('pushsubscriptionchange', async e => {
  e.waitUntil(
    (async () => {
      try {
        const WORKER  = self.__WORKER_URL__ || 'https://ayman-notifications.YOUR-SUBDOMAIN.workers.dev';
        const VAPID   = self.__VAPID_KEY__  || 'BHPVp6lMhIYO9uzsotvWy6IxzW48X_cd6G1tsNGxDqpzHMEzzLqFyPGRkTF62g1jmZhv1tdZ3TbxQhMNeYtAO_k';

        const newSub  = await self.registration.pushManager.subscribe({
          userVisibleOnly:    true,
          applicationServerKey: urlBase64ToUint8Array(VAPID),
        });

        await fetch(`${WORKER}/subscribe`, {
          method:  'POST',
          headers: { 'Content-Type': 'application/json' },
          body:    JSON.stringify({
            sub:        newSub.toJSON(),
            role:       'customer',
            identifier: 'renewed',
          }),
        });
      } catch (err) {
        console.error('pushsubscriptionchange error:', err);
      }
    })()
  );
});

// ── Helper ───────────────────────────────────────────────────────
function urlBase64ToUint8Array(b64) {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  const arr = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) arr[i] = raw.charCodeAt(i);
  return arr;
}
