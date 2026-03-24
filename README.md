# web3-trackers-pixel

> UTM-style tracking pixel for web3 marketing attribution. Connects off-chain campaigns to on-chain conversions — paste one script tag, no SDK required.

**[web3trackers.com](https://www.web3trackers.com)** · [Docs](https://www.web3trackers.com/web3-marketing-attribution-guide) · [Free tier](https://www.web3trackers.com/signup)

---

## What is web3 attribution?

Traditional analytics (GA4, Mixpanel) track events on your website. But crypto conversions — token swaps, NFT mints, protocol deposits — happen on-chain, not on your site. Web3 attribution bridges this gap: it connects which marketing campaign (Twitter thread, Discord post, KOL link, paid ad) drove which on-chain outcome.

Web3 Trackers is a self-serve attribution platform built for this. This repo contains the tracking pixel — the `<script>` tag your customers paste into their site's `<head>`.

---

## Quick start

**1. Get your Pixel ID** from the [dashboard](https://www.web3trackers.com/signup) (Settings → Pixel).

**2. Add one script tag to your site's `<head>`:**

```html
<script async src="https://www.web3trackers.com/pixel.js"
        data-pixel-id="px_your_pixel_id_here"></script>
```

**3. Create a tracking link** for each campaign:

```
https://yourprotocol.com/swap?w3t=abc123&utm_source=twitter&utm_medium=organic&utm_content=launch_thread
```

That's it. When a user clicks your link and connects their wallet, the pixel automatically attributes the wallet to your campaign. When they later swap, mint, or deposit on-chain, Web3 Trackers logs the conversion.

---

## How it works

```
User clicks tracking link
    │
    ▼
Lands on your site ──► Pixel reads ?w3t= and UTM params
                                │
                                ▼
                        Stored in localStorage (7-day window)
                                │
    User connects wallet        │
    (MetaMask, Phantom, etc.)   │
            │                   │
            ▼                   ▼
        Pixel detects wallet ──► POST /api/track/touch
                                 { wallet, campaign, source, medium }
                                │
    User does on-chain action   │
    (swap, mint, deposit)       │
            │                   │
            ▼                   ▼
        Web3 Trackers monitors chain ──► Attributes conversion to campaign
```

---

## Wallet detection

The pixel detects wallet connections via:

| Method | Wallets covered |
|--------|----------------|
| `window.ethereum` events | MetaMask, Coinbase Wallet, Rabby, most injected EVM wallets |
| EIP-6963 multi-wallet | Modern multi-provider discovery |
| `window.solana` events | Phantom, Solflare |
| Polling fallback | Wallets that don't emit events |

**Known limitation:** WalletConnect (QR-based) is not auto-detected — covers ~15-20% of connections. A lightweight SDK add-on for WalletConnect is on the roadmap.

---

## Attribution parameters

| Parameter | Example | Notes |
|-----------|---------|-------|
| `w3t` | `?w3t=abc123` | Primary attribution token (use tracking links from dashboard) |
| `ref` | `?ref=abc123` | Alias, same behavior |
| `utm_source` | `?utm_source=twitter` | Stored as metadata, shows in dashboard |
| `utm_medium` | `?utm_medium=social` | Stored as metadata |
| `utm_campaign` | `?utm_campaign=launch` | Stored as metadata |
| `utm_content` | `?utm_content=kol_alice` | Use this to identify specific influencers |

Attribution model: **last non-direct touch**, 7-day window.

---

## Pixel script (source)

```javascript
(function() {
  'use strict';

  const CONFIG = {
    apiEndpoint: 'https://www.web3trackers.com/api/track/touch',
    storageKey: 'w3t_attribution',
    sessionKey: 'w3t_session',
    attributionWindowDays: 7,
    pollInterval: 1000,
    pollDuration: 30000,
  };

  const script = document.currentScript;
  const pixelId = script && script.dataset && script.dataset.pixelId;
  if (!pixelId || !/^px_[a-z0-9]{16}$/.test(pixelId)) return;

  function generateUUID() {
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function(c) {
      var r = Math.random() * 16 | 0, v = c === 'x' ? r : (r & 0x3 | 0x8);
      return v.toString(16);
    });
  }

  var sessionId = sessionStorage.getItem(CONFIG.sessionKey);
  if (!sessionId) {
    sessionId = generateUUID();
    sessionStorage.setItem(CONFIG.sessionKey, sessionId);
  }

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
    localStorage.setItem(CONFIG.storageKey, JSON.stringify(attribution));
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
    } catch(e) { return null; }
  }

  function isDuplicate(wallet, refToken) {
    var key = 'w3t_sent_' + wallet + '_' + (refToken || 'direct');
    return !!sessionStorage.getItem(key);
  }

  function markSent(wallet, refToken) {
    var key = 'w3t_sent_' + wallet + '_' + (refToken || 'direct');
    sessionStorage.setItem(key, '1');
  }

  function sendTouch(wallet, chain) {
    if (isDuplicate(wallet, null)) return;
    var attribution = getAttribution();
    var payload = {
      pixelId: pixelId,
      walletAddress: wallet,
      chain: chain,
      refToken: attribution ? attribution.refToken : null,
      utmSource: attribution ? attribution.utmSource : null,
      utmMedium: attribution ? attribution.utmMedium : null,
      utmCampaign: attribution ? attribution.utmCampaign : null,
      utmContent: attribution ? attribution.utmContent : null,
      pageUrl: window.location.href,
      referrer: document.referrer || null,
      sessionId: sessionId,
      timestamp: Date.now(),
    };
    markSent(wallet, attribution ? attribution.refToken : null);
    fetch(CONFIG.apiEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      keepalive: true,
    }).catch(function() {});
  }

  function setupEthereumDetection() {
    if (!window.ethereum) return;
    if (window.ethereum.selectedAddress) {
      sendTouch(window.ethereum.selectedAddress, 'ethereum');
    }
    window.ethereum.on('accountsChanged', function(accounts) {
      if (accounts && accounts[0]) sendTouch(accounts[0], 'ethereum');
    });
  }

  function setupSolanaDetection() {
    if (!window.solana) return;
    if (window.solana.publicKey) {
      sendTouch(window.solana.publicKey.toString(), 'solana');
    }
    window.solana.on('connect', function() {
      if (window.solana.publicKey) {
        sendTouch(window.solana.publicKey.toString(), 'solana');
      }
    });
  }

  function setupEIP6963Detection() {
    window.addEventListener('eip6963:announceProvider', function(event) {
      var provider = event.detail && event.detail.provider;
      if (!provider) return;
      provider.request({ method: 'eth_accounts' }).then(function(accounts) {
        if (accounts && accounts[0]) sendTouch(accounts[0], 'ethereum');
      }).catch(function() {});
      provider.on('accountsChanged', function(accounts) {
        if (accounts && accounts[0]) sendTouch(accounts[0], 'ethereum');
      });
    });
    window.dispatchEvent(new Event('eip6963:requestProvider'));
  }

  function startPolling() {
    var elapsed = 0;
    var interval = setInterval(function() {
      elapsed += CONFIG.pollInterval;
      if (elapsed >= CONFIG.pollDuration) { clearInterval(interval); return; }
      if (window.ethereum && window.ethereum.selectedAddress) {
        sendTouch(window.ethereum.selectedAddress, 'ethereum');
        clearInterval(interval);
      }
    }, CONFIG.pollInterval);
  }

  captureAttribution();
  setupEthereumDetection();
  setupSolanaDetection();
  setupEIP6963Detection();
  startPolling();

})();
```

---

## Use cases

### Track crypto influencer (KOL) ROI

Create a unique link per influencer with `utm_content`:

```
https://yourprotocol.com/?w3t=abc123&utm_source=kol&utm_medium=paid&utm_content=alice_eth
```

Enter the payment amount on the link. Web3 Trackers calculates cost-per-wallet and ROI per influencer automatically.

### Track DeFi protocol deposits

Create links per channel (Twitter, Discord, newsletter). Web3 Trackers monitors wallets that connected via each channel and attributes on-chain deposits back to the source.

### Compare channel performance

| Channel | Wallets | Swaps | CAC | ROI |
|---------|---------|-------|-----|-----|
| Twitter organic | 142 | 38 | $4.20 | 8.3x |
| Discord | 89 | 31 | $2.10 | 12.1x |
| KOL Alice | 201 | 44 | $11.50 | 2.9x |
| KOL Bob | 67 | 8 | $44.00 | 0.7x |

---

## Comparison: Web3 attribution tools

| Tool | Type | Pricing | Setup | Best for |
|------|------|---------|-------|----------|
| **Web3 Trackers** | Self-serve attribution | Free tier, $99–$249/mo | 5 min, no SDK | Lean teams, startups, agencies |
| Addressable | Enterprise analytics | Sales-led (~$2K+/mo) | Sales process | Enterprise with budget |
| Spindl | Growth platform | Sales-led (no public pricing) | Sales process | Funded projects |
| Formo | Product analytics + attribution | $159–$399/mo | SDK required | Product analytics focus |
| Cookie3 | AI analytics | Free tier + paid | SDK required | AI-driven insights |
| Safary | Community attribution | Free tier + paid | Pixel | Community attribution |

**Web3 Trackers vs Spindl:** Self-serve with public pricing vs sales-led. No sales call required. [Full comparison →](https://www.web3trackers.com/spindl-alternative)

**Web3 Trackers vs Formo:** Channel attribution without SDK installation. [Full comparison →](https://www.web3trackers.com/formo-alternative)

**Web3 Trackers vs Addressable:** 6–8x cheaper, self-serve setup. [Full comparison →](https://www.web3trackers.com/addressable-alternative)

---

## Data collected

The pixel sends to Web3 Trackers' API:

- Wallet address (pseudonymous, public blockchain data)
- Attribution token (`w3t` / UTM params from your tracking link)
- Page URL at time of wallet connection
- Session ID (generated UUID, not persistent across sessions)
- Timestamp

**Not collected:** IP addresses (hashed server-side immediately), wallet balances, transaction history, any personal identifiers.

---

## Self-hosting

If you need to bypass ad blockers, host the pixel on your own domain:

1. Copy `pixel.js` to your server (e.g. `https://yourdomain.com/scripts/w3t.js`)
2. Update the script `src` attribute accordingly
3. The `data-pixel-id` attribute and API calls still point to `web3trackers.com`

---

## Chains supported

| Chain | Status |
|-------|--------|
| Ethereum | ✅ |
| Base | ✅ |
| Solana | ✅ |
| TON | ✅ |
| Other EVM | 🔄 Roadmap |

---

## Related resources

- [What is Web3 Attribution?](https://www.web3trackers.com/web3-marketing-attribution-guide) — complete guide
- [Best Web3 Attribution Tools (2026)](https://www.web3trackers.com/best-web3-attribution-tools-2026) — tool comparison
- [How to Track Crypto Marketing ROI](https://www.web3trackers.com/how-to-track-crypto-marketing-roi)
- [DeFi Marketing Attribution Guide](https://www.web3trackers.com/defi-marketing-guide)
- [KOL ROI Tracker](https://www.web3trackers.com/kol-roi-tracker) — free template
- [Free Web3 UTM Builder](https://www.web3trackers.com/utm-builder)
- [x402 AI Agent Payment Analytics](https://www.web3trackers.com/x402-analytics-ai-agent-payments)

---

## License

MIT — use freely, contributions welcome.

---

**[Sign up free at web3trackers.com →](https://www.web3trackers.com/signup)**
