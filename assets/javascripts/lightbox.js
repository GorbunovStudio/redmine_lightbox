/* global GLightbox */

(function () {
  'use strict';

  const IMAGE_EXTENSION_REGEX = /\.(png|jpe?g|jpe|gif|bmp|tiff?|webp|avif|svg)$/i;
  const PDF_EXTENSION_REGEX = /\.pdf$/i;
  const VIDEO_EXTENSION_REGEX = /\.(mp4|webm)$/i;
  const ATTACHMENT_ID_REGEX = /\/attachments\/(?:(?:download|thumbnail)\/)?(\d+)(?:\/|$)/;
  const IFRAME_SELECTOR = 'a[href][data-lightbox-iframe]';
  const URL_PARAM = 'lightbox';
  const VIDEO_MIME_TYPES = {
    mp4: 'video/mp4',
    webm: 'video/webm',
  };

  const IMAGE_SELECTORS = [
    'div.attachments a.lightbox:not(.pdf)',
    'div.attachments a.lightbox-preview',
    'table.list.files a.icon-magnifier:not([href$=".pdf"])',
    '.controller-dmsf #browser a.lightbox',
    'table.list.files td.filename a.lightbox:not(.pdf)',
    'a.optimus-dropbox-preview',
  ];

  const PDF_SELECTORS = [
    'div.attachments a.pdf',
    'table.list.files td.filename a.lightbox.pdf',
    'table.list.files a.icon-magnifier[href$=".pdf"]',
  ];

  const VIDEO_SELECTORS = [
    'div.attachments a.lightbox.video',
    'table.list.files td.filename a.lightbox.video',
  ];

  const DYNAMIC_LINK_SELECTORS = [
    'div.journal ul.journal-details a:not(.icon-download)',
    'div.journal div.thumbnails a',
    'div.attachments div.thumbnails a',
    'div.wiki a.thumbnail',
  ];

  let lightboxInstance = null;
  let thumbPanel = null;

  // Map slide links to their indexes for click delegation.
  let linkIndexMap = new Map();

  // Map attachmentId ↔ index for URL query parameter sync
  let idIndexMap = new Map();
  let indexIdMap = new Map();

  // History/state flags for URL sync
  let isLightboxOpen = false;
  let isHistoryNavigation = false;
  let isClosingFromPopstate = false;
  let initialUrlChecked = false;

  // Extract numeric attachment ID from a Redmine attachment URL.
  function parseAttachmentId(href) {
    const match = href && href.match(ATTACHMENT_ID_REGEX);
    return match ? Number.parseInt(match[1], 10) : null;
  }

  // Best-effort caption: prefer data-caption from LightboxHelper,
  // fall back to filename derived from URL path.
  function extractCaption(link) {
    if (link.dataset && link.dataset.caption) { return link.dataset.caption; }
    try {
      const url = new URL(link.href);
      return decodeURIComponent(url.pathname.split('/').pop()) || '';
    } catch {
      return '';
    }
  }

  function iframeSlideUrl(link) {
    const value = link.dataset.lightboxIframe?.trim();
    if (!value) { return null; }
    try {
      const url = new URL(value, document.baseURI);
      return ['https:', 'http:'].includes(url.protocol) && url.origin === window.location.origin ? url : null;
    } catch {
      return null;
    }
  }

  function slideLinkKey(link, iframeUrl = iframeSlideUrl(link)) {
    return iframeUrl ? JSON.stringify([link.href, iframeUrl.href]) : link.href;
  }

  function getLightboxIdFromUrl() {
    const value = new URLSearchParams(window.location.search).get(URL_PARAM);
    if (!value || !/^\d+$/.test(value)) { return null; }
    return Number.parseInt(value, 10);
  }

  function updateUrlParam(id, mode) {
    const url = new URL(window.location);
    if (id === null || id === undefined) {
      if (!url.searchParams.has(URL_PARAM)) { return; }
      url.searchParams.delete(URL_PARAM);
    } else {
      url.searchParams.set(URL_PARAM, String(id));
    }
    if (mode === 'push') {
      window.history.pushState({}, '', url);
    } else {
      window.history.replaceState({}, '', url);
    }
  }

  // Preserve media deduplication by href without swallowing iframe opt-ins.
  function collectAllLinks() {
    const allLinks = [];
    const seenLinks = new Set();

    function addLink(link) {
      const key = slideLinkKey(link);
      if (!seenLinks.has(key)) {
        seenLinks.add(key);
        allLinks.push(link);
      }
    }

    // Static image selectors
    IMAGE_SELECTORS.forEach((selector) => {
      document.querySelectorAll(selector).forEach(addLink);
    });

    document.querySelectorAll(IFRAME_SELECTOR).forEach((link) => {
      if (iframeSlideUrl(link)) { addLink(link); }
    });

    // Dynamic links: single pass for images, PDFs and videos
    DYNAMIC_LINK_SELECTORS.forEach((selector) => {
      document.querySelectorAll(selector).forEach((link) => {
        const href = link.getAttribute('href');
        if (href && (IMAGE_EXTENSION_REGEX.test(href) || PDF_EXTENSION_REGEX.test(href) || VIDEO_EXTENSION_REGEX.test(href))) {
          addLink(link);
        }
      });
    });

    // Avatar links (contact photos, user avatars) that point to image attachments
    document.querySelectorAll('a[href*="/attachments/"]').forEach((link) => {
      const img = link.querySelector('img.avatar');
      const href = link.getAttribute('href');
      if (img && href && IMAGE_EXTENSION_REGEX.test(href)) {
        // Convert /attachments/{id}/{filename} to /attachments/thumbnail/{id}/400
        const thumbnailMatch = href.match(/\/attachments\/(\d+)\//);
        if (thumbnailMatch) {
          link.href = `/attachments/thumbnail/${thumbnailMatch[1]}/400`;
        }
        addLink(link);
      }
    });

    // Static PDF selectors
    PDF_SELECTORS.forEach((selector) => {
      document.querySelectorAll(selector).forEach(addLink);
    });

    // Static video selectors
    VIDEO_SELECTORS.forEach((selector) => {
      document.querySelectorAll(selector).forEach(addLink);
    });

    return allLinks;
  }

  // GLightbox writes the title as html into the slide, but the caption is
  // plain text: file name and description are typed by the uploader.
  function escapeHtml(value) {
    return String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  // Redmine 7.1+ sends PDFs inline only on explicit request (https://www.redmine.org/issues/44400), otherwise
  // the iframe would trigger a download. Older versions ignore the parameter.
  function pdfInlineUrl(href) {
    const url = new URL(href, window.location.href);
    url.searchParams.set('disposition', 'inline');
    return url.toString();
  }

  // Build GLightbox elements array from collected links
  function buildElements(links) {
    return links.map((link) => {
      const { href } = link;
      const title = escapeHtml(extractCaption(link));
      const iframeUrl = iframeSlideUrl(link);
      if (iframeUrl) {
        return {
          content: `<iframe class="rl-iframe-slide" src="${escapeHtml(iframeUrl)}" title="${title}" style="display: block; width: 90vw; height: 90vh; border: none;"></iframe>`,
          width: '90vw',
          height: '90vh',
          draggable: false,
          title,
        };
      }
      if (PDF_EXTENSION_REGEX.test(href)) {
        return {
          content: `<iframe src="${pdfInlineUrl(href)}" style="width: 90vw; height: 90vh; border: none;"></iframe>`,
          width: '90vw',
          height: '90vh',
          title,
        };
      }
      const videoMatch = href.match(VIDEO_EXTENSION_REGEX);
      if (videoMatch) {
        const ext = videoMatch[1].toLowerCase();
        const mime = VIDEO_MIME_TYPES[ext] || 'video/mp4';
        return {
          content: `<video controls preload="metadata" style="width: 90vw; height: 90vh; max-width: 90vw; max-height: 90vh;"><source src="${href}" type="${mime}"></video>`,
          width: '90vw',
          height: '90vh',
          title,
        };
      }
      return { href, type: 'image', title };
    });
  }

  // Event delegation: single click handler on document (Punkt 5)
  // Registered once, uses linkIndexMap for O(1) lookup.
  let delegationInstalled = false;

  function handleDelegatedClick(e) {
    if (!lightboxInstance) { return; }

    const link = e.target.closest('a[href]');
    if (!link || link.classList.contains('icon-download')) { return; }
    const iframeUrl = iframeSlideUrl(link);
    if (iframeUrl && (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey)) { return; }

    const index = linkIndexMap.get(slideLinkKey(link, iframeUrl));
    if (index !== undefined) {
      e.preventDefault();
      // Apply body class synchronously so :has-style layout rules kick in
      // before the lightbox container is rendered (avoids caption jump).
      if (thumbPanel) { document.body.classList.add('rl-lightbox-thumbs'); }
      lightboxInstance.openAt(index);
    }
  }

  function setupDelegation() {
    if (delegationInstalled) { return; }
    document.addEventListener('click', handleDelegatedClick, false);
    document.addEventListener('redmine-lightbox:close', (event) => {
      if (isLightboxOpen && event.target === lightboxInstance.getActiveSlide()?.querySelector('iframe.rl-iframe-slide')) {
        lightboxInstance.close();
      }
    });
    delegationInstalled = true;
  }

  // Preserve media's history URL when an iframe shares its attachment ID.
  function updateLinkMap(links) {
    linkIndexMap = new Map();
    idIndexMap = new Map();
    links.forEach((link, index) => {
      const iframeUrl = iframeSlideUrl(link);
      linkIndexMap.set(slideLinkKey(link, iframeUrl), index);
      const id = parseAttachmentId(link.href);
      const previous = idIndexMap.get(id);
      if (id !== null && (previous === undefined || (!iframeUrl && iframeSlideUrl(links[previous])))) {
        idIndexMap.set(id, index);
      }
    });
    indexIdMap = new Map(Array.from(idIndexMap, ([id, index]) => [index, id]));
  }

  function handlePopState() {
    if (!lightboxInstance) { return; }
    isHistoryNavigation = true;

    const id = getLightboxIdFromUrl();
    if (id === null) {
      if (isLightboxOpen) {
        isClosingFromPopstate = true;
        lightboxInstance.close();
      }
      return;
    }

    const index = idIndexMap.get(id);
    if (index === undefined) {
      updateUrlParam(null, 'replace');
      return;
    }

    if (isLightboxOpen) {
      lightboxInstance.goToSlide(index);
    } else {
      if (thumbPanel) { document.body.classList.add('rl-lightbox-thumbs'); }
      lightboxInstance.openAt(index);
    }
  }

  let popstateInstalled = false;
  function setupHistoryListener() {
    if (popstateInstalled) { return; }
    window.addEventListener('popstate', handlePopState);
    popstateInstalled = true;
  }

  function openFromUrlIfPresent() {
    if (initialUrlChecked) { return; }
    initialUrlChecked = true;

    const id = getLightboxIdFromUrl();
    if (id === null) { return; }

    const index = idIndexMap.get(id);
    if (index !== undefined) {
      if (thumbPanel) { document.body.classList.add('rl-lightbox-thumbs'); }
      lightboxInstance.openAt(index);
    } else {
      updateUrlParam(null, 'replace');
    }
  }

  // Build the thumbnail strip displayed below the active slide.
  function buildThumbnailPanel(links) {
    const panel = document.createElement('div');
    panel.className = 'rl-thumbs';

    const caption = document.createElement('div');
    caption.className = 'rl-thumbs-caption';
    panel.appendChild(caption);

    const captionText = document.createElement('span');
    captionText.className = 'rl-thumbs-caption-text';
    caption.appendChild(captionText);

    // Toggle button: collapses the strip and expands the slide media so PDFs,
    // videos and large images can be viewed in full height.
    const toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.className = 'rl-thumbs-toggle';
    toggleBtn.title = 'Toggle full view';
    toggleBtn.setAttribute('aria-label', 'Toggle full view');
    toggleBtn.innerHTML = '<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true"><path d="M3 3h7v2H5v5H3V3zm11 0h7v7h-2V5h-5V3zM3 14h2v5h5v2H3v-7zm16 0h2v7h-7v-2h5v-5z"></path></svg>';
    toggleBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      document.body.classList.toggle('rl-lightbox-collapsed');
    });
    caption.appendChild(toggleBtn);

    const scroll = document.createElement('div');
    scroll.className = 'rl-thumbs-scroll';
    panel.appendChild(scroll);

    const inner = document.createElement('div');
    inner.className = 'rl-thumbs-inner';
    scroll.appendChild(inner);

    links.forEach((link, index) => {
      const title = extractCaption(link);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'rl-thumb';
      btn.dataset.index = String(index);
      btn.title = title;
      btn.setAttribute('aria-label', title || `Slide ${index + 1}`);

      const { href } = link;
      const id = parseAttachmentId(href);

      if (iframeSlideUrl(link)) {
        btn.textContent = link.dataset.lightboxThumbnailLabel || 'Preview';
      } else if (PDF_EXTENSION_REGEX.test(href)) {
        btn.classList.add('rl-thumb-pdf');
        if (id !== null) {
          // Redmine generates PDF thumbnails when Ghostscript is installed.
          // Fall back to a plain "PDF" label if the request fails.
          const img = document.createElement('img');
          img.src = `/attachments/thumbnail/${id}/200`;
          img.alt = title;
          img.loading = 'lazy';
          img.addEventListener('error', () => {
            img.remove();
            btn.textContent = 'PDF';
          });
          btn.appendChild(img);
        } else {
          btn.textContent = 'PDF';
        }
      } else if (VIDEO_EXTENSION_REGEX.test(href)) {
        btn.classList.add('rl-thumb-video');
        btn.innerHTML = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><polygon points="6,4 22,12 6,20"></polygon></svg>';
      } else if (id !== null) {
        const img = document.createElement('img');
        img.src = `/attachments/thumbnail/${id}/200`;
        img.alt = title;
        img.loading = 'lazy';
        btn.appendChild(img);
      }

      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (lightboxInstance) {
          lightboxInstance.goToSlide(index);
        }
      });

      inner.appendChild(btn);
    });

    return panel;
  }

  function attachThumbnailPanel() {
    if (!thumbPanel) { return; }
    const container = document.querySelector('.glightbox-container');
    if (container && !container.contains(thumbPanel)) {
      container.appendChild(thumbPanel);
    }
  }

  function updateActiveThumbnail(index) {
    if (!thumbPanel) { return; }
    const buttons = thumbPanel.querySelectorAll('.rl-thumb');
    buttons.forEach((btn, i) => btn.classList.toggle('active', i === index));

    const active = buttons[index];
    const captionTextEl = thumbPanel.querySelector('.rl-thumbs-caption-text');
    if (captionTextEl) { captionTextEl.textContent = active?.title || ''; }

    if (active && active.scrollIntoView) {
      active.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });
    }
  }

  function destroyThumbnailPanel() {
    if (thumbPanel) {
      thumbPanel.remove();
      thumbPanel = null;
    }
  }

  function addDropboxPreviews() {
    document.querySelectorAll('a[href*="www.dropbox.com"]:not(.optimus-dropbox-preview)').forEach((link) => {
      const url = new URL(link.href);
      if (url.hostname !== 'www.dropbox.com' || !['https:', 'http:'].includes(url.protocol) || !/\.(png|jpg)$/i.test(url.pathname)) { return; }
      if (link.nextElementSibling?.classList.contains('optimus-dropbox-preview')) { return; }

      url.searchParams.delete('dl');
      url.searchParams.set('raw', '1');
      const preview = document.createElement('a');
      preview.href = url.toString();
      preview.className = 'optimus-dropbox-preview';
      preview.dataset.caption = link.textContent.trim();
      const image = document.createElement('img');
      image.src = preview.href;
      image.alt = preview.dataset.caption;
      image.loading = 'lazy';
      preview.append(image);
      link.after(preview);
    });
  }

  function initializeLightbox() {
    addDropboxPreviews();
    const allLinks = collectAllLinks();
    if (allLinks.length === 0) { return; }

    const elements = buildElements(allLinks);

    if (lightboxInstance) {
      lightboxInstance.destroy();
    }
    destroyThumbnailPanel();
    if (elements.length > 1) {
      thumbPanel = buildThumbnailPanel(allLinks);
    }

    lightboxInstance = GLightbox({
      elements,
      touchNavigation: true,
      loop: true,
      zoomable: true,
      draggable: true,
      closeOnOutsideClick: true,
      onOpen: () => {
        isLightboxOpen = true;
        attachThumbnailPanel();
        const index = lightboxInstance.getActiveSlideIndex
          ? lightboxInstance.getActiveSlideIndex()
          : 0;
        updateActiveThumbnail(index);
        const id = indexIdMap.get(index);
        updateUrlParam(id, isHistoryNavigation || id === undefined ? 'replace' : 'push');
        isHistoryNavigation = false;
      },
      onClose: () => {
        isLightboxOpen = false;
        document.body.classList.remove('rl-lightbox-thumbs', 'rl-lightbox-collapsed');
        if (!isClosingFromPopstate) {
          updateUrlParam(null, 'push');
        }
        isClosingFromPopstate = false;
      },
    });

    if (typeof lightboxInstance.on === 'function') {
      lightboxInstance.on('slide_changed', (data) => {
        const current = data && data.current;
        if (!current) { return; }
        updateActiveThumbnail(current.index);
        updateUrlParam(indexIdMap.get(current.index), 'replace');
      });
    }

    updateLinkMap(allLinks);
    setupDelegation();
    setupHistoryListener();
    openFromUrlIfPresent();
  }

  // Debounce helper (Punkt 3)
  function debounce(fn, delay) {
    let timer = null;
    return function () {
      if (timer) { clearTimeout(timer); }
      timer = setTimeout(fn, delay);
    };
  }

  const debouncedInit = debounce(initializeLightbox, 100);

  // Initialize on DOM ready
  document.addEventListener('DOMContentLoaded', initializeLightbox);

  // Re-initialize after AJAX / tab changes via debounced handler (Punkt 3 + 4)
  document.addEventListener('ajax:complete', debouncedInit);

  if (typeof jQuery !== 'undefined') {
    jQuery(document).on('tabsactivate', debouncedInit);
  }

  // Fallback: Observe DOM changes for dynamically loaded content
  const observer = new MutationObserver((mutations) => {
    const hasNewLinks = mutations.some((mutation) => Array.from(mutation.addedNodes).some((node) => node.nodeType === 1 &&
      (node.matches(IFRAME_SELECTOR) || node.querySelector(`a.lightbox, ${IFRAME_SELECTOR}`))));
    if (hasNewLinks) {
      debouncedInit();
    }
  });

  // Observe changes to tab containers (where tabs load content)
  document.addEventListener('DOMContentLoaded', () => {
    const containers = ['history', 'user-history'];
    containers.forEach((id) => {
      const container = document.getElementById(id);
      if (container) {
        observer.observe(container, { childList: true, subtree: true });
      }
    });
  });

  // Expose internals for testing
  window.RedmineLightbox = {
    collectAllLinks,
    buildElements,
    initializeLightbox,
    debouncedInit,
    parseAttachmentId,
    extractCaption,
    buildThumbnailPanel,
    _reset() {
      lightboxInstance = null;
      linkIndexMap = new Map();
      idIndexMap = new Map();
      indexIdMap = new Map();
      isLightboxOpen = false;
      isHistoryNavigation = false;
      isClosingFromPopstate = false;
      initialUrlChecked = false;
      destroyThumbnailPanel();
    },
  };
})();
