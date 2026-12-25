// ==UserScript==
// @name         Octane Trades+
// @namespace    https://octane.wtf/
// @version      2.2.0
// @description  Mass trader plus calculator inside of this script for my beloved Octane <3
// @author       Vesper (MeowVesper in github)
// @match        https://octane.wtf/trades*
// @match        https://www.octane.wtf/trades*
// @license      CC BY-ND 4.0; https://creativecommons.org/licenses/by-nd/4.0/
// @grant        none
// @run-at       document-idle
// ==/UserScript==

// INSTRUCTIONS ABOUT THE SCRIPT
// INSTRUCTIONS ABOUT THE SCRIPT
// INSTRUCTIONS ABOUT THE SCRIPT
// INSTRUCTIONS ABOUT THE SCRIPT
// INSTRUCTIONS ABOUT THE SCRIPT
// This version is using docs from official websites (octane.wtf/docs, octomons.wtf/docs), the script is completely safe, you can check the code by yourself.
// The license of the script cannot let you modify the script, please report any bugs/suggestions in requests.
// The script is containing two modifies: Mass trade sender and Limited Calculator
// To extract owners from limited, octomons has this api: /apisite/inventory/v2/assets/{assetId}/owners?limit=100&sortOrder=Asc
// And sending mass trades by POST variable /apisite/trades/v1/trades/send
// Also script has retry mechanism, so you dont need to request new trades!

(function () {
  'use strict';

// Asked AI to setup colors for styles, thanks to Claude Sonnet ;3
  const OCTANE = 'https://octane.wtf';
  const OCTOMONS = 'https://octomons.wtf';
  const ACCENT = '#fdfdff';
  const PANEL_BG = '#121214';
  const PURPLE = '#8b5cf6';
  const PURPLE_DIM = '#6d28d9';
  const GREEN = '#34d399';
  const RED = '#f87171';
  const DEFAULT_DELAY = 1400;
  const MAX_SIDE = 4;
  const PAGE_SIZE = 28;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const qs = (sel, root = document) => root.querySelector(sel);
  function escapeHtml(s) {
    return String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function fmt(n) {
    if (n == null || Number.isNaN(n)) return '-';
    return Number(n).toLocaleString('en-US');
  }

  function getMyUserId() {
    const meta = qs('meta[name="octane-viewer"]');
    if (meta?.dataset?.id) return Number(meta.dataset.id);
    const a = qs('a[href*="/users/"][href*="/profile"]');
    if (a) {
      const m = a.getAttribute('href').match(/\/users\/(\d+)/);
      if (m) return Number(m[1]);
    }
    return null;
  }

  function avatarUrl(userId) {
    return `${OCTANE}/thumbs/avatar.ashx?userId=${userId}&width=48&height=48`;
  }

  function assetThumb(assetId) {
    return `${OCTANE}/thumbs/asset.ashx?assetId=${assetId}&width=110&height=110`;
  }

  let allCatalog = [];
  let itemDetailsCache = null;

  async function getItemDetails() {
    if (itemDetailsCache) return itemDetailsCache;
    const r = await fetch(`${OCTOMONS}/api/items/v3/itemdetails`, {
      credentials: 'omit',
      headers: { Accept: 'application/json' },
    });
    if (!r.ok) throw new Error('Octomons itemdetails failed: ' + r.status);
    const data = await r.json();
    itemDetailsCache = data.assets || {};
    allCatalog = Object.entries(itemDetailsCache).map(([id, row]) => {
      const rap = Number(row[2]) || 0;
      let value = Number(row[3]);
      if (value < 0 || Number.isNaN(value)) value = null;
      const defaultValue = Number(row[4]) || rap;
      return {
        id: Number(id),
        name: row[0] || String(id),
        acronym: row[1] || '',
        rap,
        value,
        defaultValue,
        demand: row[5],
        trend: row[6],
        projected: row[7] === 1,
        rare: row[8] === 1,
      };
    });
    allCatalog.sort((a, b) => (b.defaultValue || 0) - (a.defaultValue || 0));
    return itemDetailsCache;
  }

  function itemName(id) {
    const row = itemDetailsCache?.[String(id)];
    if (!row) return String(id);
    return Array.isArray(row) ? row[0] : row.name || String(id);
  }
  function itemRap(id) {
    const row = itemDetailsCache?.[String(id)];
    if (!row) return null;
    return Array.isArray(row) ? row[2] : row.rap;
  }
  function itemDefaultValue(id) {
    const row = itemDetailsCache?.[String(id)];
    if (!row) return null;
    if (Array.isArray(row)) return row[4] != null ? row[4] : row[2];
    return row.default_value ?? row.value ?? row.rap;
  }

  let csrfToken = null;

  async function api(path, opts = {}) {
    const url = path.startsWith('http') ? path : OCTANE + path;
    const headers = Object.assign(
      { Accept: 'application/json' },
      opts.headers || {}
    );
    if (opts.body && !headers['Content-Type']) {
      headers['Content-Type'] = 'application/json';
    }
    if (opts.method && opts.method !== 'GET' && csrfToken) {
      headers['x-csrf-token'] = csrfToken;
    }

    let res = await fetch(url, {
      method: opts.method || 'GET',
      credentials: 'include',
      headers,
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });

    if (res.status === 403 && opts.method && opts.method !== 'GET') {
      const t = res.headers.get('x-csrf-token');
      if (t) {
        csrfToken = t;
        headers['x-csrf-token'] = t;
        res = await fetch(url, {
          method: opts.method,
          credentials: 'include',
          headers,
          body: opts.body ? JSON.stringify(opts.body) : undefined,
        });
      }
    }

    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch (_) {
      data = text;
    }
    return { ok: res.ok, status: res.status, data, headers: res.headers };
  }

  function isRateLimited(r) {
    if (r.status === 429) return true;
    const msg = JSON.stringify(r.data || '').toLowerCase();
    return (
      msg.includes('rate') ||
      msg.includes('too many') ||
      msg.includes('throttle') ||
      msg.includes('slow down')
    );
  }

  async function getCollectibles(userId, maxPages = 30) {
    const items = [];
    let cursor = '';
    for (let i = 0; i < maxPages; i++) {
      const q = new URLSearchParams({ limit: '100', sortOrder: 'Desc' });
      if (cursor) q.set('cursor', cursor);
      const r = await api(
        `/apisite/inventory/v1/users/${userId}/assets/collectibles?${q}`
      );
      if (!r.ok || !r.data) break;
      const list = r.data.data || r.data;
      if (Array.isArray(list)) items.push(...list);
      cursor = r.data.nextPageCursor || r.data.nextCursor || '';
      if (!cursor) break;
      await sleep(120);
    }
    return items;
  }

  async function getOwners(assetId, maxPages = 50) {
    const owners = [];
    let cursor = '';
    for (let i = 0; i < maxPages; i++) {
      const q = new URLSearchParams({ limit: '100', sortOrder: 'Asc' });
      if (cursor) q.set('cursor', cursor);
      const r = await api(
        `/apisite/inventory/v2/assets/${assetId}/owners?${q}`
      );
      if (!r.ok || !r.data) break;
      const list = r.data.data || [];
      for (const e of list) {
        const ownerId = e.owner?.id || e.ownerId || e.playerId || e.userId;
        const uaid = e.id || e.userAssetId || e.uaid;
        if (ownerId) {
          owners.push({
            userId: Number(ownerId),
            name:
              e.owner?.displayName ||
              e.owner?.name ||
              e.name ||
              String(ownerId),
            uaid: uaid != null ? Number(uaid) : null,
            serial: e.serialNumber ?? e.serial ?? null,
            assetId: Number(assetId),
          });
        }
      }
      cursor = r.data.nextPageCursor || '';
      if (!cursor) break;
      await sleep(150);
    }
    return owners;
  }

  async function sendTrade(myUserId, theirUserId, myUaids, theirUaids, myRobux) {
    const body = {
      offers: [
        {
          userId: Number(theirUserId),
          userAssetIds: (theirUaids || []).map(Number),
          robux: null,
        },
        {
          userId: Number(myUserId),
          userAssetIds: (myUaids || []).map(Number),
          robux: myRobux ? Number(myRobux) : null,
        },
      ],
    };
    return api('/apisite/trades/v1/trades/send', { method: 'POST', body });
  }

  function normInvItem(it) {
    const uaid = it.userAssetId || it.id;
    const assetId = it.assetId || it.asset?.id;
    const name = it.name || it.asset?.name || itemName(assetId) || String(assetId);
    const serial = it.serialNumber ?? it.serial ?? null;
    const rap = it.recentAveragePrice ?? itemRap(assetId) ?? 0;
    const value = itemDefaultValue(assetId) ?? rap ?? 0;
    return {
      uaid: Number(uaid),
      assetId: Number(assetId),
      name,
      serial: serial != null ? Number(serial) : null,
      rap: Number(rap) || 0,
      value: Number(value) || 0,
      thumb: assetThumb(assetId),
    };
  }
// For now it has css part which was written by AI cus im bad in css!
  function injectStyles() {
    if (qs('#otp-styles')) return;
    const s = document.createElement('style');
    s.id = 'otp-styles';
    s.textContent = `
      #otp-btn {
        width: 40px; height: 40px; border: none; border-radius: 10px;
        background: ${ACCENT}; color: #121214; cursor: pointer;
        display: inline-flex; align-items: center; justify-content: center;
        margin-right: 6px; flex-shrink: 0;
      }
      #otp-btn:hover { filter: brightness(0.92); }
      #otp-btn svg { width: 18px; height: 18px; }

      #otp-overlay {
        position: fixed; inset: 0; z-index: 99999;
        background: rgba(0,0,0,.55); display: flex;
        align-items: center; justify-content: center;
        font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
      }
      #otp-panel {
        background: ${PANEL_BG}; color: #e8e8ea;
        width: min(980px, 96vw); max-height: 92vh; overflow: auto;
        border-radius: 14px; padding: 16px 18px 14px;
        box-shadow: 0 20px 60px rgba(0,0,0,.5);
        border: 1px solid #2a2a2e; position: relative;
      }
      #otp-panel h2 {
        margin: 0; font-size: 18px; color: ${ACCENT};
        display: flex; align-items: center; gap: 10px; flex-wrap: wrap;
      }
      .otp-close {
        position: absolute; top: 12px; right: 14px;
        background: transparent; border: none; color: #888;
        font-size: 22px; cursor: pointer; line-height: 1; z-index: 2;
      }
      .otp-close:hover { color: #fff; }

      .otp-tabs {
        display: flex; gap: 6px; margin: 12px 0 10px;
        background: #0e0e12; border: 1px solid #25252c; border-radius: 10px;
        padding: 4px; width: fit-content;
      }
      .otp-tab {
        border: none; background: transparent; color: #888;
        padding: 7px 14px; border-radius: 8px; cursor: pointer;
        font-size: 13px;
      }
      .otp-tab.on {
        background: #2a2a34; color: ${ACCENT}; font-weight: 600;
      }

      .otp-faq {
        font-size: 11px; font-weight: 600; letter-spacing: .02em;
        background: #1c1c22; color: #b8b8c8; border: 1px solid #333;
        border-radius: 999px; padding: 3px 10px; cursor: pointer;
      }
      .otp-faq:hover { color: ${ACCENT}; border-color: #555; }
      .otp-faq-box {
        display: none; margin: 0 0 10px; padding: 10px 12px;
        background: #0e0e12; border: 1px solid #2a2a32; border-radius: 10px;
        font-size: 12px; color: #a0a0b0; line-height: 1.45;
      }
      .otp-faq-box.open { display: block; }

      .otp-section-label {
        margin: 12px 0 6px; font-size: 12px; color: #9a9aaa;
        display: flex; align-items: center; justify-content: space-between; gap: 8px;
      }
      .otp-section-label strong { color: #d0d0d8; font-weight: 600; font-size: 13px; }
      .otp-hint-sm { font-size: 11px; color: #6a6a78; margin: 0 0 8px; }

      .otp-row { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; margin-bottom: 8px; }
      .otp-row input, .otp-row select,
      .otp-catalog-head input, .otp-catalog-head select {
        background: #1c1c1f; border: 1px solid #333; color: #eee;
        border-radius: 8px; padding: 8px 10px; font-size: 13px;
      }
      .otp-row input[type="number"] { width: 110px; }
      .otp-row input[type="text"] { flex: 1; min-width: 180px; }

      .otp-btn {
        background: #2a2a30; color: ${ACCENT}; border: 1px solid #3a3a42;
        border-radius: 8px; padding: 8px 14px; cursor: pointer; font-size: 13px;
      }
      .otp-btn:hover { background: #34343c; }
      .otp-btn.primary {
        background: ${ACCENT}; color: #121214; border-color: ${ACCENT}; font-weight: 600;
      }
      .otp-btn:disabled { opacity: .45; cursor: not-allowed; }

      .otp-grid {
        display: grid; grid-template-columns: repeat(auto-fill, minmax(112px, 1fr));
        gap: 8px; max-height: 240px; overflow: auto; padding: 6px;
        background: #0e0e10; border-radius: 10px; border: 1px solid #222;
      }
      .otp-grid.tall { max-height: 320px; }
      .otp-card {
        background: #1a1a1e; border: 2px solid transparent; border-radius: 10px;
        padding: 6px; cursor: pointer; text-align: center; font-size: 11px;
        transition: border-color .12s, background .12s;
      }
      .otp-card:hover { background: #222228; }
      .otp-card.selected { border-color: ${ACCENT}; background: #242428; }
      .otp-card.in-offer { outline: 1px solid #60a5fa; }
      .otp-card.in-request { outline: 1px solid #c084fc; }
      .otp-card img {
        width: 64px; height: 64px; object-fit: contain; display: block; margin: 0 auto 4px;
        background: #111; border-radius: 6px;
      }
      .otp-card .name {
        white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: #ccc;
      }
      .otp-card .meta { color: #888; font-size: 10px; }
      .otp-card .meta .v { color: #7dd3fc; }

      .otp-want-card-wrap { margin-top: 8px; }
      .otp-want-card {
        display: flex; align-items: center; gap: 12px;
        background: #1a1a1e; border: 1px solid #2a2a32; border-radius: 12px;
        padding: 10px 12px;
      }
      .otp-want-card img {
        width: 72px; height: 72px; object-fit: contain; background: #111; border-radius: 8px;
      }
      .otp-want-card .info { flex: 1; min-width: 0; }
      .otp-want-card .info .title { font-size: 14px; color: #eee; font-weight: 600; }
      .otp-want-card .info .sub { font-size: 12px; color: #888; margin-top: 2px; }

      .otp-owners {
        margin-top: 10px; max-height: 220px; overflow: auto;
        background: #0e0e10; border: 1px solid #222; border-radius: 10px;
      }
      .otp-owner-row {
        display: flex; align-items: center; gap: 10px;
        padding: 8px 10px; border-bottom: 1px solid #1a1a1e; font-size: 12px;
      }
      .otp-owner-row:last-child { border-bottom: none; }
      .otp-owner-row img {
        width: 28px; height: 28px; border-radius: 50%; background: #222; object-fit: cover;
      }
      .otp-owner-row .uname { color: #ddd; font-weight: 500; }
      .otp-owner-row .uid { color: #666; margin-left: 6px; }
      .otp-owner-row .serial { margin-left: auto; color: #888; }
      .otp-owner-row .apply-btn {
        margin-left: 8px; background: ${ACCENT}; color: #121214;
        border: none; border-radius: 6px; padding: 4px 10px; font-size: 11px;
        font-weight: 600; cursor: pointer;
      }
      .otp-owner-row .apply-btn:hover { filter: brightness(0.92); }

      #otp-progress {
        position: absolute; inset: 0; z-index: 5;
        background: rgba(10,10,12,.92); border-radius: 14px;
        display: flex; flex-direction: column; padding: 22px 24px;
        color: #e8e8ea;
      }
      #otp-progress.hidden { display: none; }
      #otp-progress .otp-prog-head {
        display: flex; align-items: center; justify-content: space-between;
        margin-bottom: 14px;
      }
      #otp-progress .otp-prog-title {
        font-size: 16px; font-weight: 600; color: ${ACCENT};
      }
      #otp-progress .otp-prog-title .dots::after {
        content: '';
        animation: otp-dots 1.2s steps(4, end) infinite;
      }
      @keyframes otp-dots {
        0% { content: ''; }
        25% { content: '.'; }
        50% { content: '..'; }
        75% { content: '...'; }
        100% { content: ''; }
      }
      #otp-progress .otp-bar-track {
        height: 10px; background: #1e1e28; border-radius: 999px; overflow: hidden;
        border: 1px solid #2a2a38;
      }
      #otp-progress .otp-bar-fill {
        height: 100%; width: 0%;
        background: linear-gradient(90deg, ${PURPLE_DIM}, ${PURPLE});
        border-radius: 999px; transition: width .35s ease;
      }
      #otp-progress .otp-pct {
        font-size: 12px; color: #a78bfa; margin: 6px 0 12px; text-align: right;
      }
      #otp-progress .otp-feed {
        flex: 1; overflow: auto; background: #0c0c10;
        border: 1px solid #222; border-radius: 10px; padding: 6px 0;
      }
      .otp-feed-row {
        display: flex; align-items: center; gap: 10px;
        padding: 7px 12px; font-size: 12px; border-bottom: 1px solid #16161c;
      }
      .otp-feed-row:last-child { border-bottom: none; }
      .otp-feed-row img {
        width: 26px; height: 26px; border-radius: 50%; background: #222; object-fit: cover;
      }
      .otp-feed-row .name { color: #ddd; flex: 1; min-width: 0;
        white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .otp-feed-row .status { color: #888; white-space: nowrap; }
      .otp-feed-row .status.ok { color: ${GREEN}; }
      .otp-feed-row .status.wait { color: #fbbf24; }
      .otp-feed-row .status.fail { color: ${RED}; }
      #otp-progress.success-mode .otp-bar-fill {
        background: linear-gradient(90deg, #059669, #34d399);
      }
      #otp-progress .otp-done-msg {
        display: none; text-align: center; margin-top: 18px;
        font-size: 15px; color: ${GREEN}; font-weight: 600;
      }
      #otp-progress.success-mode .otp-done-msg { display: block; }
      #otp-progress.success-mode .otp-prog-title { color: ${GREEN}; }

      .otc-sides {
        display: grid; grid-template-columns: 1fr 1fr; gap: 14px;
      }
      @media (max-width: 700px) {
        .otc-sides { grid-template-columns: 1fr; }
      }
      .otc-side {
        background: #0e0e12; border: 1px solid #25252c; border-radius: 12px;
        padding: 12px;
      }
      .otc-side.active-side {
        border-color: #5b5b72;
        box-shadow: 0 0 0 1px rgba(253,253,255,.08);
      }
      .otc-side-head {
        display: flex; align-items: center; justify-content: space-between;
        margin-bottom: 10px;
      }
      .otc-side-head .label {
        font-size: 13px; font-weight: 600; color: #c8c8d4;
      }
      .otc-side-head .pick {
        font-size: 11px; color: #7c7c90; cursor: pointer;
        border: 1px solid #333; border-radius: 999px; padding: 2px 8px;
        background: #1a1a20;
      }
      .otc-side.active-side .pick { color: ${ACCENT}; border-color: #555; }
      .otc-slots {
        display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px;
        min-height: 96px;
      }
      .otc-slot {
        background: #1a1a1e; border: 1px dashed #2e2e36; border-radius: 10px;
        aspect-ratio: 1; display: flex; flex-direction: column;
        align-items: center; justify-content: center; position: relative;
        overflow: hidden;
      }
      .otc-slot.filled {
        border-style: solid; border-color: #333; cursor: pointer;
      }
      .otc-slot.filled:hover { border-color: #555; }
      .otc-slot img { width: 70%; height: 70%; object-fit: contain; }
      .otc-slot .rm {
        position: absolute; top: 3px; right: 5px;
        color: #888; font-size: 14px; line-height: 1; cursor: pointer;
        background: rgba(0,0,0,.5); border-radius: 4px; padding: 0 4px;
      }
      .otc-slot .rm:hover { color: #fff; }
      .otc-side-stats {
        margin-top: 10px; font-size: 12px; color: #9a9aaa;
        display: flex; flex-direction: column; gap: 2px;
      }
      .otc-side-stats b { color: #e0e0ea; font-weight: 600; }
      .otc-robux-row {
        display: flex; align-items: center; gap: 8px; margin-top: 8px;
      }
      .otc-robux-row input {
        width: 100px; background: #1c1c1f; border: 1px solid #333;
        color: #eee; border-radius: 8px; padding: 6px 8px; font-size: 12px;
      }
      .otc-summary {
        margin: 12px 0 4px; display: flex; justify-content: center; gap: 10px;
        flex-wrap: wrap;
      }
      .otc-chip {
        background: #1a1a22; border: 1px solid #2e2e38; border-radius: 10px;
        padding: 8px 14px; font-size: 12px; color: #b0b0be;
        display: flex; align-items: center; gap: 8px;
      }
      .otc-chip .tag {
        font-size: 10px; font-weight: 700; text-transform: uppercase;
        padding: 2px 6px; border-radius: 6px;
      }
      .otc-chip .tag.win { background: rgba(52,211,153,.15); color: ${GREEN}; }
      .otc-chip .tag.lose { background: rgba(248,113,113,.15); color: ${RED}; }
      .otc-chip .tag.fair { background: rgba(253,253,255,.08); color: #c0c0cc; }
      .otc-chip .delta.up { color: ${GREEN}; }
      .otc-chip .delta.down { color: ${RED}; }
      .otp-catalog-head {
        margin-top: 14px; display: flex; gap: 8px; flex-wrap: wrap;
        align-items: center;
      }
      .otp-catalog-head input[type="search"] { flex: 1; min-width: 160px; }
      .otc-side-toggle {
        display: flex; background: #1a1a20; border-radius: 8px; padding: 2px;
        border: 1px solid #2a2a32;
      }
      .otc-side-toggle button {
        border: none; background: transparent; color: #888;
        padding: 6px 12px; border-radius: 6px; cursor: pointer; font-size: 12px;
      }
      .otc-side-toggle button.on {
        background: #2a2a34; color: ${ACCENT}; font-weight: 600;
      }
      .otp-pager {
        display: flex; align-items: center; justify-content: center;
        gap: 6px; margin-top: 10px; flex-wrap: wrap;
      }
      .otp-pager button {
        min-width: 32px; height: 32px; border-radius: 8px;
        border: 1px solid #333; background: #1a1a20; color: #ccc;
        cursor: pointer; font-size: 12px;
      }
      .otp-pager button.on {
        background: ${ACCENT}; color: #121214; border-color: ${ACCENT}; font-weight: 600;
      }
      .otp-pager button:disabled { opacity: .35; cursor: not-allowed; }
      .otp-status {
        font-size: 11px; color: #6a6a78; margin-top: 6px; text-align: center;
      }
      .otp-view { display: none; }
      .otp-view.on { display: block; }

      .otp-req-slots {
        display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px;
        min-height: 90px; margin-bottom: 10px;
      }
      .otp-req-slot {
        background: #1a1a1e; border: 1px dashed #2e2e36; border-radius: 10px;
        aspect-ratio: 1; display: flex; flex-direction: column;
        align-items: center; justify-content: center; position: relative;
        overflow: hidden;
      }
      .otp-req-slot.filled {
        border-style: solid; border-color: #333; cursor: pointer;
      }
      .otp-req-slot.filled:hover { border-color: #555; }
      .otp-req-slot img { width: 70%; height: 70%; object-fit: contain; }
      .otp-req-slot .rm {
        position: absolute; top: 3px; right: 5px;
        color: #888; font-size: 14px; line-height: 1; cursor: pointer;
        background: rgba(0,0,0,.5); border-radius: 4px; padding: 0 4px;
      }
      .otp-req-slot .rm:hover { color: #fff; }
      .otp-req-slot .serial-badge {
        position: absolute; bottom: 4px; left: 50%; transform: translateX(-50%);
        background: rgba(139,92,246,.85); color: #fff; font-size: 10px;
        font-weight: 600; padding: 1px 6px; border-radius: 999px;
      }

      .otp-serial-toggle {
        display: flex; align-items: center; gap: 6px;
        font-size: 12px; color: #9a9aaa; cursor: pointer;
        user-select: none;
      }
      .otp-serial-toggle input { accent-color: ${PURPLE}; }
      .otp-serial-toggle.on { color: ${ACCENT}; }

      .otp-serial-search-box {
        display: none; margin-bottom: 10px;
      }
      .otp-serial-search-box.show { display: block; }
    `;
    document.head.appendChild(s);
  }

  let abortSend = false;
  let activeTab = 'mass';
  let sendDelay = DEFAULT_DELAY;

  function closeOverlay() {
    abortSend = true;
    qs('#otp-overlay')?.remove();
  }

  function openShell() {
    closeOverlay();
    abortSend = false;
    const ov = document.createElement('div');
    ov.id = 'otp-overlay';
    ov.innerHTML = `
      <div id="otp-panel">
        <button class="otp-close" id="otp-close" title="Close">×</button>
        <h2>
          Octane Trades+
          <button type="button" class="otp-faq" id="otp-faq-btn">FAQ</button>
        </h2>
        <div class="otp-faq-box" id="otp-faq-box">
          This script can let you send trade requests just by some apis good luck using ig.
          Calculator uses Octomons rap &amp; values. Default value = assigned value, else rap
          Mass trade (normal): finds owners who have ALL selected items and sends one trade requesting all of them
          Serial mode: search item + serial -> apply specific limiteds to the request slots.
        </div>
        <div class="otp-tabs">
          <button type="button" class="otp-tab ${activeTab === 'mass' ? 'on' : ''}" data-tab="mass">Mass trade</button>
          <button type="button" class="otp-tab ${activeTab === 'calc' ? 'on' : ''}" data-tab="calc">Trade calculator</button>
        </div>
        <div id="otp-view-mass" class="otp-view ${activeTab === 'mass' ? 'on' : ''}"></div>
        <div id="otp-view-calc" class="otp-view ${activeTab === 'calc' ? 'on' : ''}"></div>
      </div>`;
    ov.addEventListener('click', (e) => {
      if (e.target === ov) closeOverlay();
    });
    document.body.appendChild(ov);
    qs('#otp-close').onclick = closeOverlay;
    qs('#otp-faq-btn').onclick = () => qs('#otp-faq-box').classList.toggle('open');
    ov.querySelectorAll('.otp-tab').forEach((btn) => {
      btn.onclick = () => {
        activeTab = btn.getAttribute('data-tab');
        ov.querySelectorAll('.otp-tab').forEach((b) =>
          b.classList.toggle('on', b.getAttribute('data-tab') === activeTab)
        );
        qs('#otp-view-mass').classList.toggle('on', activeTab === 'mass');
        qs('#otp-view-calc').classList.toggle('on', activeTab === 'calc');
      };
    });
  }

  const massState = {
    requestItems: [],
    catalogSearch: '',
    catalogSort: 'value_desc',
    catalogPage: 1,
    serialMode: false,
  };

  async function initMassTrade() {
    const root = qs('#otp-view-mass');
    if (!root) return;
    const myId = getMyUserId();
    if (!myId) {
      root.innerHTML = `<div style="padding:12px;color:#f87171">Could not detect your user id. Stay logged in.</div>`;
      return;
    }

    root.innerHTML = `
      <div class="otp-section-label">
        <strong>Your current limiteds</strong>
        <select id="otp-sort">
          <option value="serial_asc">Serial (Low to High)</option>
          <option value="rap_desc">RAP (High to Low)</option>
          <option value="rap_asc">RAP (Low to High)</option>
          <option value="value_desc">Value (High to Low)</option>
          <option value="value_asc">Value (Low to High)</option>
        </select>
      </div>
      <p class="otp-hint-sm">If you dont see your limiteds, please enable inventory visibility.</p>
      <div class="otp-grid" id="otp-my-grid">
        <div style="padding:14px;color:#666;grid-column:1/-1">Loading…</div>
      </div>
      <div class="otp-row" style="margin-top:8px">
        <label style="font-size:12px;color:#888">+ Robux</label>
        <input type="number" id="otp-my-robux" min="0" value="0">
        <label style="font-size:12px;color:#888;margin-left:12px">Delay (ms)</label>
        <input type="number" id="otp-delay" min="400" step="100" value="${DEFAULT_DELAY}">
      </div>

      <div class="otp-section-label">
        <strong>Items you want to request (up to 4)</strong>
        <label class="otp-serial-toggle" id="otp-serial-toggle-label">
          <input type="checkbox" id="otp-serial-mode"> Serial mode
        </label>
      </div>
      <p class="otp-hint-sm" id="otp-req-hint">Normal mode: finds owners who have ALL selected items.</p>
      <div class="otp-req-slots" id="otp-req-slots"></div>

      <div class="otp-serial-search-box" id="otp-serial-search-box">
        <div class="otp-row">
          <input type="text" id="otp-serial-item-search" placeholder="Search item">
          <input type="number" id="otp-serial-num" min="1" placeholder="Serial #" style="width:90px">
          <button class="otp-btn primary" id="otp-serial-find" type="button">Search</button>
        </div>
        <div id="otp-serial-results" class="otp-owners" style="display:none;margin-top:8px"></div>
        <div class="otp-status" id="otp-serial-status"></div>
      </div>

      <div id="otp-normal-catalog">
        <div class="otp-catalog-head">
          <input type="search" id="otp-mass-search" placeholder="Search items to request">
          <select id="otp-mass-sort">
            <option value="value_desc">Value (High to Low)</option>
            <option value="value_asc">Value (Low to High)</option>
            <option value="rap_desc">RAP (High to Low)</option>
            <option value="rap_asc">RAP (Low to High)</option>
            <option value="name_asc">Name (A–Z)</option>
          </select>
        </div>
        <div class="otp-grid tall" id="otp-mass-grid"></div>
        <div class="otp-pager" id="otp-mass-pager"></div>
        <div class="otp-status" id="otp-mass-status"></div>
      </div>

      <div class="otp-row" style="margin-top:16px">
        <button class="otp-btn primary" id="otp-send" disabled>Send trades</button>
      </div>

      <div id="otp-progress" class="hidden">
        <div class="otp-prog-head">
          <div class="otp-prog-title">Sending trades<span class="dots"></span></div>
          <button class="otp-close" id="otp-prog-close" title="Cancel" style="position:static">×</button>
        </div>
        <div class="otp-bar-track"><div class="otp-bar-fill" id="otp-bar-fill"></div></div>
        <div class="otp-pct" id="otp-pct">0%</div>
        <div class="otp-feed" id="otp-feed"></div>
        <div class="otp-done-msg" id="otp-done-msg">All done</div>
      </div>
    `;

    qs('#otp-prog-close').onclick = () => {
      abortSend = true;
    };

    const selectedUaids = new Set();
    let myItems = [];

    try {
      await getItemDetails();
      const raw = await getCollectibles(myId);
      myItems = raw.map(normInvItem).filter((x) => x.uaid && x.assetId);
      sortAndRender();
      renderMassRequestSlots();
      renderMassCatalog();
    } catch (e) {
      const grid = qs('#otp-my-grid');
      if (grid) {
        grid.innerHTML = `<div style="padding:14px;color:#f87171;grid-column:1/-1">Failed to load inventory. Enable inventory visibility and try again.</div>`;
      }
    }

    qs('#otp-sort').onchange = () => sortAndRender();
    qs('#otp-delay').oninput = (e) => {
      sendDelay = Math.max(400, Number(e.target.value) || DEFAULT_DELAY);
    };
    qs('#otp-my-robux')?.addEventListener('input', updateSendEnabled);

    qs('#otp-serial-mode').onchange = (e) => {
      massState.serialMode = e.target.checked;
      const label = qs('#otp-serial-toggle-label');
      label.classList.toggle('on', massState.serialMode);
      qs('#otp-serial-search-box').classList.toggle('show', massState.serialMode);
      qs('#otp-normal-catalog').style.display = massState.serialMode ? 'none' : 'block';
      qs('#otp-req-hint').textContent = massState.serialMode
        ? 'Serial mode: search item + serial, then Apply to add specific limiteds.'
        : 'Normal mode: finds owners who have ALL selected items.';
      massState.requestItems = [];
      renderMassRequestSlots();
      updateSendEnabled();
      qs('#otp-serial-results').style.display = 'none';
      qs('#otp-serial-status').textContent = '';
    };

    qs('#otp-mass-search').oninput = (e) => {
      massState.catalogSearch = e.target.value;
      massState.catalogPage = 1;
      renderMassCatalog();
    };
    qs('#otp-mass-sort').onchange = (e) => {
      massState.catalogSort = e.target.value;
      massState.catalogPage = 1;
      renderMassCatalog();
    };

    qs('#otp-send').onclick = () => startSending(myId, selectedUaids);

    // Serial search
    qs('#otp-serial-find').onclick = () => doSerialSearch(myId);

    function sortAndRender() {
      const mode = qs('#otp-sort')?.value || 'serial_asc';
      const sorted = [...myItems];
      sorted.sort((a, b) => {
        switch (mode) {
          case 'rap_desc':
            return (b.rap || 0) - (a.rap || 0);
          case 'rap_asc':
            return (a.rap || 0) - (b.rap || 0);
          case 'value_desc':
            return (b.value || 0) - (a.value || 0);
          case 'value_asc':
            return (a.value || 0) - (b.value || 0);
          case 'serial_asc':
          default: {
            const as = a.serial == null ? Infinity : a.serial;
            const bs = b.serial == null ? Infinity : b.serial;
            return as - bs;
          }
        }
      });
      renderMyGrid(sorted);
    }

    function renderMyGrid(list) {
      const grid = qs('#otp-my-grid');
      if (!grid) return;
      if (!list.length) {
        grid.innerHTML = `<div style="padding:14px;color:#666;grid-column:1/-1">No limiteds found. Enable inventory visibility if needed.</div>`;
        return;
      }
      grid.innerHTML = '';
      for (const it of list) {
        const card = document.createElement('div');
        card.className =
          'otp-card' + (selectedUaids.has(it.uaid) ? ' selected' : '');
        card.innerHTML = `
          <img src="${it.thumb}" alt="" loading="lazy" onerror="this.style.opacity=.3">
          <div class="name" title="${escapeHtml(it.name)}">${escapeHtml(it.name)}</div>
          <div class="meta">#${it.serial ?? '-'} · RAP ${fmt(it.rap)}</div>
        `;
        card.onclick = () => {
          if (selectedUaids.has(it.uaid)) selectedUaids.delete(it.uaid);
          else {
            if (selectedUaids.size >= 4) return;
            selectedUaids.add(it.uaid);
          }
          card.classList.toggle('selected', selectedUaids.has(it.uaid));
          updateSendEnabled();
        };
        grid.appendChild(card);
      }
    }

    function updateSendEnabled() {
      const btn = qs('#otp-send');
      if (!btn) return;
      const hasOffer =
        selectedUaids.size > 0 || Number(qs('#otp-my-robux')?.value) > 0;
      btn.disabled = !(hasOffer && massState.requestItems.length > 0);
    }

    function renderMassRequestSlots() {
      const el = qs('#otp-req-slots');
      if (!el) return;
      el.innerHTML = '';
      for (let i = 0; i < MAX_SIDE; i++) {
        const it = massState.requestItems[i];
        const slot = document.createElement('div');
        slot.className = 'otp-req-slot' + (it ? ' filled' : '');
        if (it) {
          const serialBadge =
            it.serial != null
              ? `<span class="serial-badge">#${it.serial}</span>`
              : '';
          slot.innerHTML = `
            <span class="rm" title="Remove">×</span>
            <img src="${assetThumb(it.id)}" alt="" loading="lazy" onerror="this.style.opacity=.3">
            ${serialBadge}
          `;
          const remove = () => {
            massState.requestItems.splice(i, 1);
            renderMassRequestSlots();
            if (!massState.serialMode) renderMassCatalog();
            updateSendEnabled();
          };
          slot.querySelector('.rm').onclick = (e) => {
            e.stopPropagation();
            remove();
          };
          slot.onclick = remove;
        }
        el.appendChild(slot);
      }
    }

    function filteredMassCatalog() {
      let list = allCatalog.slice();
      const q = massState.catalogSearch.trim().toLowerCase();
      if (q) {
        list = list.filter(
          (it) =>
            it.name.toLowerCase().includes(q) ||
            String(it.id).includes(q) ||
            (it.acronym && it.acronym.toLowerCase().includes(q))
        );
      }
      list.sort((a, b) => {
        switch (massState.catalogSort) {
          case 'value_asc':
            return (a.defaultValue || 0) - (b.defaultValue || 0);
          case 'rap_desc':
            return (b.rap || 0) - (a.rap || 0);
          case 'rap_asc':
            return (a.rap || 0) - (b.rap || 0);
          case 'name_asc':
            return a.name.localeCompare(b.name);
          case 'value_desc':
          default:
            return (b.defaultValue || 0) - (a.defaultValue || 0);
        }
      });
      return list;
    }

    function renderMassCatalog() {
      const grid = qs('#otp-mass-grid');
      const pager = qs('#otp-mass-pager');
      const status = qs('#otp-mass-status');
      if (!grid) return;

      const list = filteredMassCatalog();
      const pages = Math.max(1, Math.ceil(list.length / PAGE_SIZE));
      if (massState.catalogPage > pages) massState.catalogPage = pages;
      const start = (massState.catalogPage - 1) * PAGE_SIZE;
      const pageItems = list.slice(start, start + PAGE_SIZE);
      const reqIds = new Set(massState.requestItems.map((x) => x.id));

      grid.innerHTML = '';
      for (const it of pageItems) {
        const card = document.createElement('div');
        card.className = 'otp-card' + (reqIds.has(it.id) ? ' in-request' : '');
        card.innerHTML = `
          <img src="${assetThumb(it.id)}" alt="" loading="lazy" onerror="this.style.opacity=.3">
          <div class="name" title="${escapeHtml(it.name)}">${escapeHtml(it.name)}</div>
          <div class="meta">RAP ${fmt(it.rap)}</div>
          <div class="meta">Value <span class="v">${fmt(it.defaultValue)}</span></div>
        `;
        card.onclick = () => {
          if (reqIds.has(it.id)) return;
          if (massState.requestItems.length >= MAX_SIDE) return;
          massState.requestItems.push({
            id: it.id,
            name: it.name,
            rap: it.rap,
            defaultValue: it.defaultValue,
            uaid: null,
            serial: null,
            ownerId: null,
            ownerName: null,
          });
          renderMassRequestSlots();
          renderMassCatalog();
          updateSendEnabled();
        };
        grid.appendChild(card);
      }

      pager.innerHTML = '';
      const prev = document.createElement('button');
      prev.textContent = '‹';
      prev.disabled = massState.catalogPage <= 1;
      prev.onclick = () => {
        massState.catalogPage--;
        renderMassCatalog();
      };
      pager.appendChild(prev);

      const maxButtons = 7;
      let from = Math.max(1, massState.catalogPage - 3);
      let to = Math.min(pages, from + maxButtons - 1);
      from = Math.max(1, to - maxButtons + 1);
      for (let p = from; p <= to; p++) {
        const b = document.createElement('button');
        b.textContent = String(p);
        if (p === massState.catalogPage) b.className = 'on';
        b.onclick = () => {
          massState.catalogPage = p;
          renderMassCatalog();
        };
        pager.appendChild(b);
      }

      const next = document.createElement('button');
      next.textContent = '›';
      next.disabled = massState.catalogPage >= pages;
      next.onclick = () => {
        massState.catalogPage++;
        renderMassCatalog();
      };
      pager.appendChild(next);

      if (status) {
        status.textContent = `${list.length} limiteds · page ${massState.catalogPage}/${pages}`;
      }
    }

    async function doSerialSearch(myId) {
      const searchQ = qs('#otp-serial-item-search').value.trim().toLowerCase();
      const serial = Number(qs('#otp-serial-num').value);
      const status = qs('#otp-serial-status');
      const results = qs('#otp-serial-results');

      if (!searchQ || !serial || serial < 1) {
        status.textContent = 'Enter item name/id and a serial number.';
        results.style.display = 'none';
        return;
      }

      status.textContent = 'Searching…';
      results.style.display = 'none';
      results.innerHTML = '';

      const hits = allCatalog.filter(
        (it) =>
          it.name.toLowerCase().includes(searchQ) ||
          String(it.id).includes(searchQ) ||
          (it.acronym && it.acronym.toLowerCase().includes(searchQ))
      );

      if (!hits.length) {
        status.textContent = 'No items matched that search.';
        return;
      }

      const toCheck = hits.slice(0, 5);
      let found = [];

      for (const item of toCheck) {
        try {
          const owners = await getOwners(item.id);
          for (const o of owners) {
            if (
              o.userId !== myId &&
              o.uaid &&
              o.serial != null &&
              Number(o.serial) === serial
            ) {
              found.push({
                item,
                owner: o,
              });
            }
          }
        } catch (_) {}
      }

      if (!found.length) {
        status.textContent = `No public owner found for serial #${serial}.`;
        results.style.display = 'none';
        return;
      }

      status.textContent = `Found ${found.length} match${found.length > 1 ? 'es' : ''}`;
      results.style.display = 'block';
      results.innerHTML = found
        .map(
          (f, idx) => `
        <div class="otp-owner-row" data-idx="${idx}">
          <img src="${assetThumb(f.item.id)}" alt="" style="width:28px;height:28px;border-radius:6px;object-fit:contain">
          <span class="uname">${escapeHtml(f.item.name)}</span>
          <span class="uid">${escapeHtml(f.owner.name)} (${f.owner.userId})</span>
          <span class="serial">#${f.owner.serial}</span>
          <button type="button" class="apply-btn" data-idx="${idx}">Apply</button>
        </div>`
        )
        .join('');

      results.querySelectorAll('.apply-btn').forEach((btn) => {
        btn.onclick = () => {
          const idx = Number(btn.getAttribute('data-idx'));
          const f = found[idx];
          if (!f) return;
          if (massState.requestItems.length >= MAX_SIDE) {
            status.textContent = 'Request slots full (max 4).';
            return;
          }
          // prevent exact duplicate
          if (
            massState.requestItems.some(
              (x) => x.uaid === f.owner.uaid
            )
          ) {
            status.textContent = 'That exact limited is already in the request list.';
            return;
          }
          massState.requestItems.push({
            id: f.item.id,
            name: f.item.name,
            rap: f.item.rap,
            defaultValue: f.item.defaultValue,
            uaid: f.owner.uaid,
            serial: f.owner.serial,
            ownerId: f.owner.userId,
            ownerName: f.owner.name,
          });
          renderMassRequestSlots();
          updateSendEnabled();
          status.textContent = `Added ${f.item.name} #${f.owner.serial} from ${f.owner.name}`;
        };
      });
    }

    // Intersection of owners who have ALL requested assets
    async function findOwnersWithAll(assetIds, myId) {
      if (!assetIds.length) return [];

      const ownersByAsset = {};
      for (const id of assetIds) {
        ownersByAsset[id] = await getOwners(id);
      }

      const userMap = new Map();

      for (const assetId of assetIds) {
        for (const o of ownersByAsset[assetId]) {
          if (o.userId === myId || !o.uaid) continue;
          if (!userMap.has(o.userId)) {
            userMap.set(o.userId, {
              name: o.name,
              uaids: new Map(),
            });
          }
          // keep first uaid found for that asset (any serial)
          if (!userMap.get(o.userId).uaids.has(assetId)) {
            userMap.get(o.userId).uaids.set(assetId, o.uaid);
          }
        }
      }

      const result = [];
      for (const [userId, data] of userMap) {
        if (data.uaids.size === assetIds.length) {
          result.push({
            userId,
            name: data.name,
            uaids: assetIds.map((id) => data.uaids.get(id)),
          });
        }
      }
      return result;
    }

    async function startSending(myId, selectedUaids) {
      const myUaids = [...selectedUaids];
      const myRobux = Number(qs('#otp-my-robux')?.value) || 0;
      if (!myUaids.length && !myRobux) return;
      if (!massState.requestItems.length) return;

      abortSend = false;

      const prog = qs('#otp-progress');
      const fill = qs('#otp-bar-fill');
      const pct = qs('#otp-pct');
      const feed = qs('#otp-feed');
      const title = qs('#otp-progress .otp-prog-title');
      const doneMsg = qs('#otp-done-msg');

      prog.classList.remove('hidden', 'success-mode');
      if (title) title.innerHTML = 'Sending trades<span class="dots"></span>';
      if (doneMsg) {
        doneMsg.style.display = '';
        doneMsg.style.color = '';
        doneMsg.textContent = 'All done';
      }
      fill.style.width = '0%';
      pct.textContent = '0%';
      feed.innerHTML = '';

      let targets = [];

      if (massState.serialMode) {
        // Group specific limiteds by owner
        const byOwner = new Map();
        for (const it of massState.requestItems) {
          if (!it.uaid || !it.ownerId) continue;
          if (!byOwner.has(it.ownerId)) {
            byOwner.set(it.ownerId, {
              userId: it.ownerId,
              name: it.ownerName || String(it.ownerId),
              uaids: [],
            });
          }
          const entry = byOwner.get(it.ownerId);
          if (!entry.uaids.includes(it.uaid) && entry.uaids.length < 4) {
            entry.uaids.push(it.uaid);
          }
        }
        targets = [...byOwner.values()];
      } else {
        // Normal mode: intersection of owners who own ALL assets
        const assetIds = [
          ...new Set(massState.requestItems.map((x) => x.id)),
        ];
        if (title) title.innerHTML = 'Finding owners<span class="dots"></span>';
        targets = await findOwnersWithAll(assetIds, myId);
      }

      if (!targets.length) {
        prog.classList.add('hidden');
        alert(
          massState.serialMode
            ? 'No valid specific limiteds to send to.'
            : 'No owners found who have all of the selected items.'
        );
        return;
      }

      if (title) title.innerHTML = 'Sending trades<span class="dots"></span>';

      const total = targets.length;
      let done = 0;

      function setProgress() {
        const p = total ? Math.round((done / total) * 100) : 100;
        fill.style.width = p + '%';
        pct.textContent = p + '%';
      }

      function addFeed(o, statusText, cls) {
        const row = document.createElement('div');
        row.className = 'otp-feed-row';
        row.innerHTML = `
          <img src="${avatarUrl(o.userId)}" alt="" onerror="this.style.opacity=.4">
          <span class="name">${escapeHtml(o.name)}</span>
          <span class="status ${cls}">${escapeHtml(statusText)}</span>
        `;
        feed.appendChild(row);
        feed.scrollTop = feed.scrollHeight;
        return row;
      }

      for (const o of targets) {
        if (abortSend) break;

        const row = addFeed(o, 'sending…', 'wait');
        let success = false;
        let attempts = 0;

        while (!success && !abortSend && attempts < 8) {
          attempts++;
          const r = await sendTrade(
            myId,
            o.userId,
            myUaids,
            o.uaids.slice(0, 4),
            myRobux || null
          );

          if (r.ok) {
            success = true;
            row.querySelector('.status').textContent = 'ok, sent';
            row.querySelector('.status').className = 'status ok';
          } else if (isRateLimited(r)) {
            row.querySelector('.status').textContent =
              'rate limited, waiting…';
            row.querySelector('.status').className = 'status wait';
            await sleep(sendDelay + attempts * 600);
          } else {
            const msg =
              r.data?.errors?.[0]?.message ||
              (typeof r.data === 'string' ? r.data : null) ||
              `error ${r.status}`;
            row.querySelector('.status').textContent = String(msg).slice(0, 80);
            row.querySelector('.status').className = 'status fail';
            break;
          }
        }

        done++;
        setProgress();
        if (!abortSend) await sleep(sendDelay);
      }

      setProgress();
      if (!abortSend) {
        prog.classList.add('success-mode');
        if (title) title.textContent = 'Completed';
        const okCount = feed.querySelectorAll('.status.ok').length;
        const failCount = feed.querySelectorAll('.status.fail').length;
        if (doneMsg) {
          doneMsg.textContent = `Completed - ${okCount} sent, ${failCount} failed`;
        }
      } else {
        if (title) title.textContent = 'Stopped';
        if (doneMsg) {
          doneMsg.style.display = 'block';
          doneMsg.style.color = '#fbbf24';
          doneMsg.textContent = 'Stopped by user';
        }
      }
    }
  }

  const calcState = {
    offer: [],
    request: [],
    offerRobux: 0,
    requestRobux: 0,
    side: 'offer',
    sort: 'value_desc',
    search: '',
    page: 1,
  };

  function sideTotals(side) {
    const list = side === 'offer' ? calcState.offer : calcState.request;
    const robux = side === 'offer' ? calcState.offerRobux : calcState.requestRobux;
    let value = robux;
    let rap = robux;
    for (const it of list) {
      value += it.defaultValue || it.rap || 0;
      rap += it.rap || 0;
    }
    return { value, rap };
  }

  async function initCalculator() {
    const root = qs('#otp-view-calc');
    if (!root) return;

    root.innerHTML = `<div class="otp-status" id="otc-load">Loading Octomons item data…</div>`;
    try {
      await getItemDetails();
    } catch (e) {
      root.innerHTML = `<div style="padding:12px;color:#f87171">${escapeHtml(e.message)}</div>`;
      return;
    }
    renderCalculator();
  }

  function renderCalculator() {
    const root = qs('#otp-view-calc');
    if (!root) return;

    const o = sideTotals('offer');
    const r = sideTotals('request');

    const dVal = r.value - o.value;
    const dRap = r.rap - o.rap;

    function chip(label, delta) {
      let tag = 'fair';
      let tagText = 'Fair';
      let cls = '';
      if (delta > 0) {
        tag = 'win';
        tagText = 'You Win';
        cls = 'up';
      } else if (delta < 0) {
        tag = 'lose';
        tagText = 'You Lose';
        cls = 'down';
      }
      const arrow = delta > 0 ? '↑' : delta < 0 ? '↓' : '·';
      return `
        <div class="otc-chip">
          <span>${label}</span>
          <span class="tag ${tag}">${tagText}</span>
          <span class="delta ${cls}">${arrow} ${fmt(Math.abs(delta))}</span>
        </div>`;
    }

    root.innerHTML = `
      <div class="otc-sides">
        <div class="otc-side ${calcState.side === 'offer' ? 'active-side' : ''}" data-side="offer">
          <div class="otc-side-head">
            <span class="label">Offer</span>
            <button type="button" class="pick" data-pick="offer">Selecting here</button>
          </div>
          <div class="otc-slots" id="otc-offer-slots"></div>
          <div class="otc-robux-row">
            <span style="font-size:12px;color:#888">+ Robux</span>
            <input type="number" id="otc-offer-robux" min="0" value="${calcState.offerRobux}">
          </div>
          <div class="otc-side-stats">
            <div>Value <b>${fmt(o.value)}</b></div>
            <div>RAP <b>${fmt(o.rap)}</b></div>
          </div>
        </div>
        <div class="otc-side ${calcState.side === 'request' ? 'active-side' : ''}" data-side="request">
          <div class="otc-side-head">
            <span class="label">Request</span>
            <button type="button" class="pick" data-pick="request">Selecting here</button>
          </div>
          <div class="otc-slots" id="otc-request-slots"></div>
          <div class="otc-robux-row">
            <span style="font-size:12px;color:#888">+ Robux</span>
            <input type="number" id="otc-request-robux" min="0" value="${calcState.requestRobux}">
          </div>
          <div class="otc-side-stats">
            <div>Value <b>${fmt(r.value)}</b></div>
            <div>RAP <b>${fmt(r.rap)}</b></div>
          </div>
        </div>
      </div>

      <div class="otc-summary">
        ${chip('Value', dVal)}
        ${chip('RAP', dRap)}
      </div>

      <div class="otp-catalog-head">
        <div class="otc-side-toggle">
          <button type="button" data-sidebtn="offer" class="${calcState.side === 'offer' ? 'on' : ''}">Add to Offer</button>
          <button type="button" data-sidebtn="request" class="${calcState.side === 'request' ? 'on' : ''}">Add to Request</button>
        </div>
        <input type="search" id="otc-search" placeholder="Search items" value="${escapeHtml(calcState.search)}">
        <select id="otc-sort">
          <option value="value_desc" ${calcState.sort === 'value_desc' ? 'selected' : ''}>Value (High to Low)</option>
          <option value="value_asc" ${calcState.sort === 'value_asc' ? 'selected' : ''}>Value (Low to High)</option>
          <option value="rap_desc" ${calcState.sort === 'rap_desc' ? 'selected' : ''}>RAP (High to Low)</option>
          <option value="rap_asc" ${calcState.sort === 'rap_asc' ? 'selected' : ''}>RAP (Low to High)</option>
          <option value="name_asc" ${calcState.sort === 'name_asc' ? 'selected' : ''}>Name (A–Z)</option>
        </select>
      </div>
      <div class="otp-grid tall" id="otc-grid"></div>
      <div class="otp-pager" id="otc-pager"></div>
      <div class="otp-status" id="otc-status"></div>
    `;

    root.querySelectorAll('[data-pick]').forEach((btn) => {
      btn.onclick = () => {
        calcState.side = btn.getAttribute('data-pick');
        renderCalculator();
      };
    });
    root.querySelectorAll('[data-sidebtn]').forEach((btn) => {
      btn.onclick = () => {
        calcState.side = btn.getAttribute('data-sidebtn');
        renderCalculator();
      };
    });
    root.querySelectorAll('.otc-side').forEach((el) => {
      el.addEventListener('click', (e) => {
        if (e.target.closest('.otc-slot') || e.target.closest('input')) return;
        calcState.side = el.getAttribute('data-side');
        renderCalculator();
      });
    });

    qs('#otc-offer-robux').oninput = (e) => {
      calcState.offerRobux = Math.max(0, Number(e.target.value) || 0);
      renderCalculator();
    };
    qs('#otc-request-robux').oninput = (e) => {
      calcState.requestRobux = Math.max(0, Number(e.target.value) || 0);
      renderCalculator();
    };

    qs('#otc-search').oninput = (e) => {
      calcState.search = e.target.value;
      calcState.page = 1;
      renderCalcCatalog();
    };
    qs('#otc-sort').onchange = (e) => {
      calcState.sort = e.target.value;
      calcState.page = 1;
      renderCalcCatalog();
    };

    renderCalcSlots('offer');
    renderCalcSlots('request');
    renderCalcCatalog();
  }

  function renderCalcSlots(side) {
    const el = qs(side === 'offer' ? '#otc-offer-slots' : '#otc-request-slots');
    if (!el) return;
    const list = side === 'offer' ? calcState.offer : calcState.request;
    el.innerHTML = '';
    for (let i = 0; i < MAX_SIDE; i++) {
      const it = list[i];
      const slot = document.createElement('div');
      slot.className = 'otc-slot' + (it ? ' filled' : '');
      if (it) {
        slot.innerHTML = `
          <span class="rm" title="Remove">×</span>
          <img src="${assetThumb(it.id)}" alt="" loading="lazy" onerror="this.style.opacity=.3">
        `;
        const remove = () => {
          list.splice(i, 1);
          renderCalculator();
        };
        slot.querySelector('.rm').onclick = (e) => {
          e.stopPropagation();
          remove();
        };
        slot.onclick = remove;
      }
      el.appendChild(slot);
    }
  }

  function filteredCatalog() {
    let list = allCatalog.slice();
    const q = calcState.search.trim().toLowerCase();
    if (q) {
      list = list.filter(
        (it) =>
          it.name.toLowerCase().includes(q) ||
          String(it.id).includes(q) ||
          (it.acronym && it.acronym.toLowerCase().includes(q))
      );
    }
    list.sort((a, b) => {
      switch (calcState.sort) {
        case 'value_asc':
          return (a.defaultValue || 0) - (b.defaultValue || 0);
        case 'rap_desc':
          return (b.rap || 0) - (a.rap || 0);
        case 'rap_asc':
          return (a.rap || 0) - (b.rap || 0);
        case 'name_asc':
          return a.name.localeCompare(b.name);
        case 'value_desc':
        default:
          return (b.defaultValue || 0) - (a.defaultValue || 0);
      }
    });
    return list;
  }

  function renderCalcCatalog() {
    const grid = qs('#otc-grid');
    const pager = qs('#otc-pager');
    const status = qs('#otc-status');
    if (!grid) return;

    const list = filteredCatalog();
    const pages = Math.max(1, Math.ceil(list.length / PAGE_SIZE));
    if (calcState.page > pages) calcState.page = pages;
    const start = (calcState.page - 1) * PAGE_SIZE;
    const pageItems = list.slice(start, start + PAGE_SIZE);

    const offerIds = new Set(calcState.offer.map((x) => x.id));
    const reqIds = new Set(calcState.request.map((x) => x.id));

    grid.innerHTML = '';
    for (const it of pageItems) {
      const card = document.createElement('div');
      let extra = '';
      if (offerIds.has(it.id)) extra = ' in-offer';
      if (reqIds.has(it.id)) extra += ' in-request';
      card.className = 'otp-card' + extra;
      const valLabel =
        it.value != null ? fmt(it.value) : fmt(it.defaultValue);
      card.innerHTML = `
        <img src="${assetThumb(it.id)}" alt="" loading="lazy" onerror="this.style.opacity=.3">
        <div class="name" title="${escapeHtml(it.name)}">${escapeHtml(it.name)}</div>
        <div class="meta">RAP ${fmt(it.rap)}</div>
        <div class="meta">Value <span class="v">${valLabel}</span></div>
      `;
      card.onclick = () => {
        const target =
          calcState.side === 'offer' ? calcState.offer : calcState.request;
        if (target.length >= MAX_SIDE) return;
        target.push({
          id: it.id,
          name: it.name,
          rap: it.rap,
          value: it.value,
          defaultValue: it.defaultValue,
        });
        renderCalculator();
      };
      grid.appendChild(card);
    }

    pager.innerHTML = '';
    const prev = document.createElement('button');
    prev.textContent = '‹';
    prev.disabled = calcState.page <= 1;
    prev.onclick = () => {
      calcState.page--;
      renderCalcCatalog();
    };
    pager.appendChild(prev);

    const maxButtons = 7;
    let from = Math.max(1, calcState.page - 3);
    let to = Math.min(pages, from + maxButtons - 1);
    from = Math.max(1, to - maxButtons + 1);
    for (let p = from; p <= to; p++) {
      const b = document.createElement('button');
      b.textContent = String(p);
      if (p === calcState.page) b.className = 'on';
      b.onclick = () => {
        calcState.page = p;
        renderCalcCatalog();
      };
      pager.appendChild(b);
    }

    const next = document.createElement('button');
    next.textContent = '›';
    next.disabled = calcState.page >= pages;
    next.onclick = () => {
      calcState.page++;
      renderCalcCatalog();
    };
    pager.appendChild(next);

    if (status) {
      status.textContent = `${list.length} limiteds · page ${calcState.page}/${pages}`;
    }
  }

  async function openApp() {
    injectStyles();
    openShell();
    await Promise.all([initMassTrade(), initCalculator()]);
  }

  function tryMount() {
    injectStyles();

    const h1 = qs('.trades-header h1, h1');
    if (h1 && /trades/i.test(h1.textContent.trim()) && !h1.dataset.otp) {
      h1.textContent = 'Trades+';
      h1.dataset.otp = '1';
    }

    if (qs('#otp-btn')) {
      const h = qs('.trades-header h1');
      if (h && h.textContent.trim() === 'Trades') h.textContent = 'Trades+';
      return true;
    }

    const actions = qs('.trades-header-actions');
    const infoBtn =
      qs('.trades-header-actions button[aria-label="How to trade"]') ||
      qs('.trades-header-actions button');

    const btn = document.createElement('button');
    btn.id = 'otp-btn';
    btn.type = 'button';
    btn.title = 'Octane Trades+';
    btn.setAttribute('aria-label', 'Octane Trades+');
    btn.innerHTML = `
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"
           stroke-linecap="round" stroke-linejoin="round">
        <path d="M7 7h11l-3-3"/><path d="M17 7v7"/>
        <path d="M17 17H6l3 3"/><path d="M7 17V10"/>
      </svg>`;
    btn.onclick = (e) => {
      e.preventDefault();
      e.stopPropagation();
      openApp();
    };

    if (actions && infoBtn) {
      actions.insertBefore(btn, infoBtn);
      return true;
    }
    if (actions) {
      actions.prepend(btn);
      return true;
    }

    btn.style.position = 'fixed';
    btn.style.bottom = '80px';
    btn.style.right = '20px';
    btn.style.zIndex = '99998';
    document.body.appendChild(btn);
    return true;
  }

  let tries = 0;
  const timer = setInterval(() => {
    tries++;
    tryMount();
    if (tries > 40) clearInterval(timer);
  }, 500);
  tryMount();
})();
