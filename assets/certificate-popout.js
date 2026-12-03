/**
 * S3 certificate PDFs open in an in-page dialog.
 *
 * Grading-lab pages (GIA, IGI) refuse to be framed, so those links keep the
 * sized popup in the diamond product section. A cross-origin PDF opened with
 * window.open ignores the popup size and becomes a full browser tab. The S3
 * files are application/pdf with no attachment disposition and no frame
 * blocking, so the dialog can show them inline on desktop and mobile.
 *
 * Only https PDFs on Amazon S3 hosts are framed. Every other certificate
 * link is left to its own handler.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.LMNYCertificate = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function isS3Host(host) {
    if (host === 's3.amazonaws.com') return true;
    if (/^s3[.-][a-z0-9-]+\.amazonaws\.com$/.test(host)) return true;
    if (/^[a-z0-9][a-z0-9.-]*\.s3\.amazonaws\.com$/.test(host)) return true;
    if (/^[a-z0-9][a-z0-9.-]*\.s3[.-][a-z0-9-]+\.amazonaws\.com$/.test(host)) return true;
    return false;
  }

  function isPdfPath(pathname) {
    var path = String(pathname || '').toLowerCase();
    return path.endsWith('.pdf') && !path.endsWith('/.pdf');
  }

  /**
   * Iframe URL for a certificate that should open in the dialog.
   * Empty string means the click should keep its existing behavior.
   */
  function inlineCertificateUrl(value) {
    if (typeof value !== 'string') return '';
    var raw = value.trim();
    if (!raw || /\s/.test(raw)) return '';
    var url;
    try {
      url = new URL(raw);
    } catch (err) {
      return '';
    }
    if (url.protocol !== 'https:' || url.username || url.password) return '';
    if (!isS3Host(url.hostname.toLowerCase()) || !isPdfPath(url.pathname)) return '';
    url.hash = 'navpanes=0&view=FitH';
    return url.toString();
  }

  function certificateClickAction(href, click) {
    var flags = click || {};
    if (flags.defaultPrevented || flags.button || flags.metaKey || flags.ctrlKey || flags.shiftKey || flags.altKey) {
      return 'passthrough';
    }
    return inlineCertificateUrl(href) ? 'modal' : 'passthrough';
  }

  function openDialog(doc, frameUrl, link) {
    var dialog = doc.getElementById('LmCertDialog');
    if (!dialog) {
      dialog = doc.createElement('dialog');
      dialog.id = 'LmCertDialog';
      dialog.className = 'pdp-dialog pdp-dialog--certificate';
      dialog.setAttribute('aria-labelledby', 'LmCertDialogTitle');
      dialog.innerHTML = '<div class="pdp-dialog__header"><h2 id="LmCertDialogTitle">Certificate</h2><button type="button" class="pdp-dialog__close" data-pdp-dialog-close aria-label="Close">X</button></div><iframe class="pdp-dialog__cert-frame" title="Grading certificate" referrerpolicy="no-referrer"></iframe>';
      dialog.addEventListener('click', function (event) {
        if (event.target === dialog) dialog.close();
        else if (event.target.closest && event.target.closest('[data-pdp-dialog-close]')) dialog.close();
      });
      dialog.addEventListener('close', function () {
        var frame = dialog.querySelector('iframe');
        if (frame) frame.removeAttribute('src');
        var opener = dialog._certOpener;
        dialog._certOpener = null;
        if (opener && opener.focus) opener.focus({ preventScroll: true });
      });
      doc.body.appendChild(dialog);
    }
    var frame = dialog.querySelector('iframe');
    if (frame) frame.src = frameUrl;
    dialog._certOpener = link;
    if (!dialog.open && typeof dialog.showModal === 'function') dialog.showModal();
  }

  function install(doc) {
    doc = doc || (typeof document !== 'undefined' ? document : null);
    if (!doc || !doc.documentElement || doc.documentElement.dataset.lmCertReady === 'on') return;
    if (typeof doc.createElement !== 'function') return;
    var probe = doc.createElement('dialog');
    if (!probe || typeof probe.showModal !== 'function') return;
    doc.documentElement.dataset.lmCertReady = 'on';
    doc.addEventListener('click', function (event) {
      var target = event.target;
      if (!target || !target.closest) return;
      var link = target.closest('a[data-cert-popout]');
      if (!link) return;
      var href = link.getAttribute('href');
      if (certificateClickAction(href, {
        defaultPrevented: event.defaultPrevented,
        button: event.button,
        metaKey: event.metaKey,
        ctrlKey: event.ctrlKey,
        shiftKey: event.shiftKey,
        altKey: event.altKey
      }) !== 'modal') return;
      event.preventDefault();
      event.stopPropagation();
      openDialog(doc, inlineCertificateUrl(href), link);
    }, true);
  }

  if (typeof document !== 'undefined') install(document);

  return {
    inlineCertificateUrl: inlineCertificateUrl,
    certificateClickAction: certificateClickAction,
    install: install
  };
});
