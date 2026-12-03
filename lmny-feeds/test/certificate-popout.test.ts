import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const cert = require('../../assets/certificate-popout.js') as {
  inlineCertificateUrl: (value: unknown) => string;
  certificateClickAction: (href: string, click?: Record<string, unknown>) => 'modal' | 'passthrough';
  install: (doc: FakeDoc) => void;
};

const themeFile = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

const sample = JSON.parse(
  readFileSync(new URL('./fixtures/srd-sample.json', import.meta.url), 'utf8'),
) as { TABLE: Array<{ CERTIFICATEURL?: string }> };

const srdCerts = sample.TABLE.map((row) => row.CERTIFICATEURL).filter((url): url is string => Boolean(url));
const liveSrdCert = srdCerts.find((url) => !url.endsWith('/.pdf'));
if (!liveSrdCert) throw new Error('fixture is missing an S3 certificate URL');

const plainClick = { button: 0, defaultPrevented: false, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false };

type FakeFrame = { src: string; removeAttribute: (name: string) => void };
type FakeDialog = {
  id: string;
  className: string;
  open: boolean;
  iframe: FakeFrame;
  attrs: Record<string, string>;
  innerHTML: string;
  showModal: () => void;
  close: () => void;
  setAttribute: (name: string, value: string) => void;
  querySelector: (selector: string) => FakeFrame | null;
  addEventListener: (type: string, fn: (event?: { target?: unknown }) => void) => void;
  _certOpener: { focus: (opts?: { preventScroll?: boolean }) => void } | null;
};
type FakeLink = {
  getAttribute: (name: string) => string | null;
  closest: (selector: string) => FakeLink | null;
  focus: (opts?: { preventScroll?: boolean }) => void;
  focused: boolean;
};
type FakeEvent = {
  target: FakeLink;
  button: number;
  defaultPrevented: boolean;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  prevented: boolean;
  stopped: boolean;
  preventDefault: () => void;
  stopPropagation: () => void;
};
type FakeDoc = {
  documentElement: { dataset: Record<string, string> };
  body: { appendChild: (el: FakeDialog) => void };
  getElementById: (id: string) => FakeDialog | null;
  createElement: (tag: string) => FakeDialog;
  addEventListener: (type: string, fn: (event: FakeEvent) => void, capture?: boolean) => void;
  listeners: Array<{ type: string; fn: (event: FakeEvent) => void; capture?: boolean }>;
  dialogs: FakeDialog[];
};

function fakeDocument(): FakeDoc {
  const doc = {
    documentElement: { dataset: {} as Record<string, string> },
    listeners: [] as FakeDoc['listeners'],
    dialogs: [] as FakeDialog[],
    body: {
      appendChild(el: FakeDialog) {
        doc.dialogs.push(el);
      },
    },
    getElementById(id: string) {
      return doc.dialogs.find((el) => el.id === id) ?? null;
    },
    createElement(tag: string): FakeDialog {
      const listeners: Record<string, Array<(event?: { target?: unknown }) => void>> = {};
      const iframe: FakeFrame = {
        src: '',
        removeAttribute(name: string) {
          if (name === 'src') this.src = '';
        },
      };
      const dialog: FakeDialog = {
        id: '',
        className: '',
        open: false,
        iframe,
        attrs: {},
        innerHTML: '',
        _certOpener: null,
        showModal() {
          this.open = true;
        },
        close() {
          this.open = false;
          for (const fn of listeners.close ?? []) fn();
        },
        setAttribute(name: string, value: string) {
          this.attrs[name] = value;
        },
        querySelector(selector: string) {
          return selector === 'iframe' ? iframe : null;
        },
        addEventListener(type: string, fn: (event?: { target?: unknown }) => void) {
          (listeners[type] ??= []).push(fn);
        },
      };
      if (tag !== 'dialog') throw new Error(tag);
      return dialog;
    },
    addEventListener(type: string, fn: (event: FakeEvent) => void, capture?: boolean) {
      doc.listeners.push({ type, fn, capture });
    },
  };
  return doc;
}

function click(doc: FakeDoc, href: string, extra: Partial<FakeEvent> = {}) {
  const link: FakeLink = {
    focused: false,
    getAttribute: (name) => (name === 'href' ? href : null),
    closest: (selector) => (selector === 'a[data-cert-popout]' ? link : null),
    focus() {
      link.focused = true;
    },
  };
  const event: FakeEvent = {
    target: link,
    button: 0,
    defaultPrevented: false,
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    prevented: false,
    stopped: false,
    preventDefault() {
      event.prevented = true;
      event.defaultPrevented = true;
    },
    stopPropagation() {
      event.stopped = true;
    },
    ...extra,
  };
  const listener = doc.listeners.find((item) => item.type === 'click' && item.capture);
  if (!listener) throw new Error('missing capture listener');
  listener.fn(event);
  return { event, link, dialog: doc.getElementById('LmCertDialog') };
}

describe('S3 certificate pop-out', () => {
  it('frames feed certificate PDFs and leaves grading-lab links alone', () => {
    expect(liveSrdCert).toMatch(/^https:\/\/s3media\.s3\.ap-southeast-1\.amazonaws\.com\/.+\.pdf$/);
    for (const url of srdCerts) {
      if (url.endsWith('/.pdf')) {
        expect(cert.inlineCertificateUrl(url)).toBe('');
        expect(cert.certificateClickAction(url, plainClick)).toBe('passthrough');
      } else {
        const framed = cert.inlineCertificateUrl(url);
        expect(framed.startsWith(url)).toBe(true);
        expect(framed.endsWith('#navpanes=0&view=FitH')).toBe(true);
        expect(cert.certificateClickAction(url, plainClick)).toBe('modal');
      }
    }

    const passthrough = [
      'https://www.gia.edu/report-check?reportno=2205551234',
      'https://www.igi.org/verify-your-report/?r=6455949159',
      'https://api.igi.org/viewpdf.php?r=x/LG612345678.pdf',
      'https://dnalinks.in/certificate_images/6455949159.pdf',
      'https://certificate.test/report',
      'http://s3media.s3.ap-southeast-1.amazonaws.com/Vision360/Certificate/6551637889.pdf',
      'https://user:pass@s3media.s3.ap-southeast-1.amazonaws.com/Vision360/Certificate/6551637889.pdf',
      'https://s3media.s3.ap-southeast-1.amazonaws.com.evil.com/cert.pdf',
      'https://evil.example/s3.amazonaws.com/cert.pdf',
      'https://s3.amazonaws.com/bucket/.pdf',
    ];
    for (const url of passthrough) {
      expect(cert.inlineCertificateUrl(url), url).toBe('');
      expect(cert.certificateClickAction(url, plainClick), url).toBe('passthrough');
    }

    expect(cert.inlineCertificateUrl('https://s3.amazonaws.com/bucket/cert.pdf')).toContain('#navpanes=0&view=FitH');
    expect(cert.inlineCertificateUrl('https://bucket.s3.amazonaws.com/cert.PDF')).toContain('cert.PDF');
    expect(cert.inlineCertificateUrl('https://s3.eu-west-1.amazonaws.com/bucket/cert.pdf')).not.toBe('');
    expect(cert.inlineCertificateUrl('https://bucket.s3-us-east-1.amazonaws.com/cert.pdf')).not.toBe('');
    expect(cert.certificateClickAction(liveSrdCert, { ...plainClick, metaKey: true })).toBe('passthrough');
    expect(cert.certificateClickAction(liveSrdCert, { ...plainClick, button: 1 })).toBe('passthrough');
  });

  it('opens an in-page dialog for an S3 certificate and does not claim the click otherwise', () => {
    const doc = fakeDocument();
    cert.install(doc);
    cert.install(doc);
    expect(doc.listeners).toHaveLength(1);

    const gia = click(doc, 'https://www.gia.edu/report-check?reportno=2205551234');
    expect(gia.event.prevented).toBe(false);
    expect(gia.event.stopped).toBe(false);
    expect(gia.dialog).toBeNull();

    const opened = click(doc, liveSrdCert);
    expect(opened.event.prevented).toBe(true);
    expect(opened.event.stopped).toBe(true);
    expect(opened.dialog?.open).toBe(true);
    expect(opened.dialog?.className).toContain('pdp-dialog--certificate');
    expect(opened.dialog?.innerHTML).toContain('>Certificate<');
    expect(opened.dialog?.innerHTML).toContain('aria-label="Close">X</button>');
    expect(opened.dialog?.innerHTML).toContain('title="Grading certificate"');
    expect(opened.dialog?.innerHTML).not.toMatch(/https?:|amazonaws|s3media/i);
    expect(opened.dialog?.iframe.src).toBe(cert.inlineCertificateUrl(liveSrdCert));

    opened.dialog?.close();
    expect(opened.dialog?.open).toBe(false);
    expect(opened.dialog?.iframe.src).toBe('');
    expect(opened.link.focused).toBe(true);

    const modified = click(doc, liveSrdCert, { metaKey: true });
    expect(modified.event.prevented).toBe(false);
  });

  it('wires the dialog on the product page, ring builder, and comparison without naming the supplier', () => {
    const popout = themeFile('assets/certificate-popout.js');
    const diamond = themeFile('sections/main-product-diamond.liquid');
    const builder = themeFile('assets/ring-builder-flow.js');
    const comparison = themeFile('assets/diamond-comparison.js');
    expect(themeFile('layout/theme.liquid')).toContain("{{ 'certificate-popout.js' | asset_url | script_tag }}");
    expect(themeFile('assets/theme.css')).toContain('.pdp-dialog--certificate');
    expect(popout).toContain("addEventListener('click'");
    expect(popout).toContain('true);');
    expect(popout).toContain('aria-label="Close">X</button>');
    expect(popout).not.toMatch(/[^\x00-\x7F]/);
    expect(popout).not.toMatch(/\bsrd\b|srd\.world|vision360/i);
    expect(diamond.match(/href="\{\{ m\.cert_url \}\}" data-cert-popout/g)).toHaveLength(2);
    expect(diamond).toContain("window.open(url, 'lmny-certificate'");
    expect(diamond).toContain('assets/certificate-popout.js');
    expect(builder).toContain('data-cert-popout target="_blank" rel="noopener">${esc(t(\'report\'))}');
    expect(comparison).toContain("anchor.setAttribute('data-cert-popout', '')");
    expect(comparison).not.toMatch(/target\s*=\s*['"]_blank['"]/);
  });
});
