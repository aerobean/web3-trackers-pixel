/**
 * Web3 Trackers Pixel v1.0
 * https://www.web3trackers.com
 *
 * UTM-style attribution for web3 teams.
 * Connects off-chain marketing campaigns to on-chain conversions.
 *
 * Usage:
 *   <script async src="https://www.web3trackers.com/pixel.js"
 *           data-pixel-id="px_your_pixel_id_here"></script>
 *
 * Get your Pixel ID at: https://www.web3trackers.com/signup
 * Docs: https://www.web3trackers.com/web3-marketing-attribution-guide
 *
 * MIT License
 */
(function () {
  'use strict';

  var CONFIG = {
    apiEndpoint: 'https://www.web3trackers.com/api/track/touch',
    storageKey: 'w3t_attribution',
    sessionKey: 'w3t_session',
    attributionWindowDays: 7,
    pollInterval: 1000,
    pollDuration: 30000,
  };

  var script = document.currentScript;
  var pixelId = script && script.dataset && script.dataset.pixelId;
  if (!pixelId || !/^px_[a-z0-9]{16}$/.test(pixelId)) return;

  // ─── Session ID ───────────────────────────────────────────────────────────

  function generateUUID() {
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
      var r = (Math.random() * 16) | 0,
        v = c === 'x' ? r : (r & 0x3) | 0x8;
      return v.toString(16);
    });
  }

  var sessionId = sessionStorage.getItem(CONFIG.sessionKey);
  if (!sessionId) {
    sessionId = generateUUID();
    sessionStorage.setItem(CONFIG.sessionKey, sessionId);
  }

  // ─── Attribution capture ──────────────────────────────────────────────────

  function captureAttribution() {
    var params = new URLSearchParams(window.location.search);
    var refToken = params.get('w3t') || params.get('ref');
    if (!refToken) return;
    var attribution = {
      refToken: refToken,
      utmSource: params.get('utm_source'),
      utmMedium: params.get('utm_medium'),
      utmCampaign: params.get('utm_campaign'),
      utmContent: params.get('utm_content'),
      expiresAt: Date.now() + CONFIG.attributionWindowDays * 86400000,
    };
    try {
      localStorage.setItem(CONFIG.storageKey, JSON.stringify(attribution));
    } catch (e) {}
  }

  function getAttribution() {
    try {
      var raw = localStorage.getItem(CONFIG.storageKey);
      if (!raw) return null;
      var data = JSON.parse(raw);
      if (Date.now() > data.expiresAt) {
        localStorage.removeItem(CONFIG.storageKey);
        return null;
      }
      return data;
    } catch (e) {
      return null;
    }
  }

  // ─── Deduplication ────────────────────────────────────────────────────────

  function dedupKey(wallet, refToken) {
    return 'w3t_sent_' + wallet.toLowerCase() + '_' + (refToken || 'direct');
  }

  function isDuplicate(wallet, refToken) {
    return !!sessionStorage.getItem(dedupKey(wallet, refToken));
  }

  function markSent(wallet, refToken) {
    sessionStorage.setItem(dedupKey(wallet, refToken), '1');
  }

  // ─── Touch event ──────────────────────────────────────────────────────────

  function sendTouch(wallet, chain) {
    if (!wallet) return;
    var attribution = getAttribution();
    var refToken = attribution ? attribution.refToken : null;
    if (isDuplicate(wallet, refToken)) return;
    markSent(wallet, refToken);

    var payload = {
      pixelId: pixelId,
      walletAddress: wallet,
      chain: chain,
      refToken: refToken,
      utmSource: attribution ? attribution.utmSource : null,
      utmMedium: attribution ? attribution.utmMedium : null,
      utmCampaign: attribution ? attribution.utmCampaign : null,
      utmContent: attribution ? attribution.utmContent : null,
      pageUrl: window.location.href,
      referrer: document.referrer || null,
      sessionId: sessionId,
      timestamp: Date.now(),
    };

    fetch(CONFIG.apiEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      keepalive: true,
    }).catch(function () {});
  }

  // ─── Wallet detection: EVM (window.ethereum) ─────────────────────────────

  function setupEthereumDetection() {
    if (!window.ethereum) return;
    if (window.ethereum.selectedAddress) {
      sendTouch(window.ethereum.selectedAddress, 'ethereum');
    }
    try {
      window.ethereum.on('accountsChanged', function (accounts) {
        if (accounts && accounts[0]) sendTouch(accounts[0], 'ethereum');
      });
    } catch (e) {}
  }

  // ─── Wallet detection: Solana (window.solana) ────────────────────────────

  function setupSolanaDetection() {
    if (!window.solana) return;
    if (window.solana.publicKey) {
      sendTouch(window.solana.publicKey.toString(), 'solana');
    }
    try {
      window.solana.on('connect', function () {
        if (window.solana.publicKey) {
          sendTouch(window.solana.publicKey.toString(), 'solana');
        }
      });
    } catch (e) {}
  }

  // ─── Wallet detection: EIP-6963 (multi-wallet discovery) ─────────────────

  function setupEIP6963Detection() {
    window.addEventListener('eip6963:announceProvider', function (event) {
      var provider = event.detail && event.detail.provider;
      if (!provider) return;
      try {
        provider
          .request({ method: 'eth_accounts' })
          .then(function (accounts) {
            if (accounts && accounts[0]) sendTouch(accounts[0], 'ethereum');
          })
          .catch(function () {});
        provider.on('accountsChanged', function (accounts) {
          if (accounts && accounts[0]) sendTouch(accounts[0], 'ethereum');
        });
      } catch (e) {}
    });
    window.dispatchEvent(new Event('eip6963:requestProvider'));
  }

  // ─── Wallet detection: polling fallback ──────────────────────────────────
  // For wallets that don't emit events (e.g. some mobile in-app browsers)

  function startPolling() {
    var elapsed = 0;
    var interval = setInterval(function () {
      elapsed += CONFIG.pollInterval;
      if (elapsed >= CONFIG.pollDuration) {
        clearInterval(interval);
        return;
      }
      if (window.ethereum && window.ethereum.selectedAddress) {
        sendTouch(window.ethereum.selectedAddress, 'ethereum');
        clearInterval(interval);
      }
    }, CONFIG.pollInterval);
  }

  // ─── Init ─────────────────────────────────────────────────────────────────

  captureAttribution();
  setupEthereumDetection();
  setupSolanaDetection();
  setupEIP6963Detection();
  startPolling();
})();
