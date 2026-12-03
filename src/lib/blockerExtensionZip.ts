/**
 * Pure-TypeScript PKZIP builder (STORE method with IEEE CRC-32) that packages a
 * ready-to-install Chrome / Edge / Brave Manifest V3 extension pre-configured to
 * permanently block your own browser (including Gmail's googleusercontent.com proxy)
 * from ever triggering your BeaconMail tracking pixels.
 */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function buildZipBlob(files: Array<{ name: string; content: string }>): Blob {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const file of files) {
    const nameBytes = encoder.encode(file.name);
    const dataBytes = encoder.encode(file.content);
    const checksum = crc32(dataBytes);

    // Local file header (30 bytes + name)
    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true); // Local file header signature
    lv.setUint16(4, 20, true); // Version needed
    lv.setUint16(6, 0x0800, true); // UTF-8 filename flag
    lv.setUint16(8, 0, true); // Compression: STORE
    lv.setUint16(10, 0, true); // Mod time
    lv.setUint16(12, 0x5421, true); // Mod date
    lv.setUint32(14, checksum, true);
    lv.setUint32(18, dataBytes.length, true);
    lv.setUint32(22, dataBytes.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    localHeader.set(nameBytes, 30);

    localParts.push(localHeader, dataBytes);

    // Central directory header (46 bytes + name)
    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0x5421, true);
    cv.setUint32(16, checksum, true);
    cv.setUint32(20, dataBytes.length, true);
    cv.setUint32(24, dataBytes.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    centralHeader.set(nameBytes, 46);

    centralParts.push(centralHeader);
    offset += localHeader.length + dataBytes.length;
  }

  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);

  // End of central directory record (22 bytes)
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const allParts = [...localParts, ...centralParts, eocd];
  const totalLen = allParts.reduce((sum, part) => sum + part.byteLength, 0);
  const combined = new Uint8Array(new ArrayBuffer(totalLen));
  let pos = 0;
  for (const part of allParts) {
    combined.set(part, pos);
    pos += part.byteLength;
  }

  return new Blob([combined], { type: 'application/zip' });
}

function extractHost(baseUrl: string): string {
  try {
    return new URL(baseUrl).host;
  } catch {
    return 'beaconai-alpha.vercel.app';
  }
}

export function downloadSelfViewBlockerExtension(effectiveBaseUrl: string): void {
  const host = extractHost(effectiveBaseUrl);
  const escapedHostRegex = host.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const folder = 'beaconmail-self-view-blocker';

  const manifestJson = JSON.stringify(
    {
      manifest_version: 3,
      name: 'BeaconMail Self-View Blocker',
      version: '1.0.0',
      description: `Prevents your own browser (including Gmail Sent folder) from triggering ${host} email tracking pixels.`,
      permissions: ['declarativeNetRequest'],
      host_permissions: [
        'https://mail.google.com/*',
        'https://outlook.live.com/*',
        'https://outlook.office.com/*',
        `https://${host}/*`,
      ],
      declarative_net_request: {
        rule_resources: [
          {
            id: 'block_own_pixels',
            enabled: true,
            path: 'rules.json',
          },
        ],
      },
      content_scripts: [
        {
          matches: [
            'https://mail.google.com/*',
            'https://outlook.live.com/*',
            'https://outlook.office.com/*',
          ],
          js: ['content.js'],
          run_at: 'document_start',
          all_frames: true,
          world: 'MAIN',
        },
      ],
    },
    null,
    2
  );

  const rulesJson = JSON.stringify(
    [
      {
        id: 1,
        priority: 1,
        action: { type: 'block' },
        condition: {
          urlFilter: `||${host}/t/`,
          resourceTypes: ['image'],
          excludedInitiatorDomains: [host],
        },
      },
      {
        id: 2,
        priority: 1,
        action: { type: 'block' },
        condition: {
          urlFilter: `||${host}/i/`,
          resourceTypes: ['image'],
          excludedInitiatorDomains: [host],
        },
      },
    ],
    null,
    2
  );

  const contentJs = `// BeaconMail Self-View Blocker — prevents your own Gmail / Outlook browser from loading your tracking pixels
(function () {
  var TRACKER_HOST = ${JSON.stringify(host)};
  var BLANK_GIF = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
  var HTML_IMG_REGEX = new RegExp(
    '(<img\\\\b[^>]*\\\\bsrc\\\\s*=\\\\s*["\\'])([^"\\']*${escapedHostRegex}\\\\/[ti]\\\\/[^"\\']*)(["\\'][^>]*>)',
    'gi'
  );

  function isOwnTrackingPixel(url) {
    if (typeof url !== 'string' || !url) return false;
    var lower = url.toLowerCase();
    var targetT = (TRACKER_HOST + '/t/').toLowerCase();
    var targetI = (TRACKER_HOST + '/i/').toLowerCase();
    return (
      lower.indexOf(targetT) !== -1 ||
      lower.indexOf(encodeURIComponent(targetT)) !== -1 ||
      lower.indexOf(targetI) !== -1 ||
      lower.indexOf(encodeURIComponent(targetI)) !== -1
    );
  }

  // 1. Intercept img.src = ...
  var srcDesc = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src');
  if (srcDesc && srcDesc.set && srcDesc.get) {
    Object.defineProperty(HTMLImageElement.prototype, 'src', {
      configurable: true,
      enumerable: true,
      get: function () {
        return srcDesc.get.call(this);
      },
      set: function (val) {
        if (isOwnTrackingPixel(String(val))) {
          srcDesc.set.call(this, BLANK_GIF);
          return;
        }
        srcDesc.set.call(this, val);
      },
    });
  }

  // 2. Intercept element.setAttribute('src', ...)
  var origSetAttr = Element.prototype.setAttribute;
  Element.prototype.setAttribute = function (name, value) {
    if (typeof name === 'string' && name.toLowerCase() === 'src' && isOwnTrackingPixel(String(value))) {
      return origSetAttr.call(this, name, BLANK_GIF);
    }
    return origSetAttr.call(this, name, value);
  };

  // 3. Intercept innerHTML before the browser parses Gmail's proxied <img> tags
  var innerDesc = Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML');
  if (innerDesc && innerDesc.set && innerDesc.get) {
    Object.defineProperty(Element.prototype, 'innerHTML', {
      configurable: true,
      enumerable: true,
      get: function () {
        return innerDesc.get.call(this);
      },
      set: function (html) {
        if (
          typeof html === 'string' &&
          (html.indexOf(TRACKER_HOST + '/t/') !== -1 || html.indexOf(TRACKER_HOST + '/i/') !== -1)
        ) {
          var cleaned = html.replace(HTML_IMG_REGEX, '$1' + BLANK_GIF + '$3');
          return innerDesc.set.call(this, cleaned);
        }
        return innerDesc.set.call(this, html);
      },
    });
  }

  // 4. Fallback MutationObserver for any parser-inserted nodes
  function scrubNode(node) {
    if (!node || node.nodeType !== 1) return;
    if (node.tagName === 'IMG') {
      var curSrc = node.getAttribute('src') || node.src || '';
      if (isOwnTrackingPixel(curSrc)) {
        origSetAttr.call(node, 'src', BLANK_GIF);
      }
    }
    if (node.querySelectorAll) {
      var imgs = node.querySelectorAll('img');
      for (var i = 0; i < imgs.length; i++) {
        var s = imgs[i].getAttribute('src') || imgs[i].src || '';
        if (isOwnTrackingPixel(s)) {
          origSetAttr.call(imgs[i], 'src', BLANK_GIF);
        }
      }
    }
  }

  var observer = new MutationObserver(function (mutations) {
    for (var i = 0; i < mutations.length; i++) {
      var m = mutations[i];
      if (m.type === 'attributes') {
        scrubNode(m.target);
      } else if (m.addedNodes) {
        for (var j = 0; j < m.addedNodes.length; j++) {
          scrubNode(m.addedNodes[j]);
        }
      }
    }
  });

  if (document.documentElement) {
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['src'],
    });
  }
})();
`;

  const readmeTxt = `BeaconMail Self-View Blocker (${host})
==================================================

How to install in Chrome, Edge, or Brave (takes 30 seconds, once ever):
1. Unzip this downloaded folder.
2. Open chrome://extensions (or edge://extensions) in your browser.
3. Turn ON "Developer mode" in the top-right corner.
4. Click "Load unpacked" and select the unzipped "${folder}" folder.
5. Refresh your Gmail tab.

From now on, opening your own Sent messages in Gmail or Outlook will NEVER
trigger a view on your BeaconMail tracker, while every client/recipient view
continues to track normally!
`;

  const zipBlob = buildZipBlob([
    { name: `${folder}/manifest.json`, content: manifestJson },
    { name: `${folder}/rules.json`, content: rulesJson },
    { name: `${folder}/content.js`, content: contentJs },
    { name: `${folder}/README.txt`, content: readmeTxt },
  ]);

  const url = URL.createObjectURL(zipBlob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${folder}.zip`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
