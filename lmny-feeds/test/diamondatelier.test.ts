import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  diamondAtelierCredentialsFromEnv,
  fetchDiamondAtelierCertified,
  loginDiamondAtelier,
  profileRows,
  withoutPrivateFields,
} from '../src/feeds/diamondatelier.js';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

describe('Diamond Atelier client', () => {
  it('requires both secrets', () => {
    expect(() => diamondAtelierCredentialsFromEnv({})).toThrow(/DIAMOND_ATELIER_USERNAME/);
    expect(
      diamondAtelierCredentialsFromEnv({ DIAMOND_ATELIER_USERNAME: ' u ', DIAMOND_ATELIER_PASSWORD: 'p' }),
    ).toEqual({ username: 'u', password: 'p' });
  });

  it('logs in and keeps the party fields', async () => {
    let sent: any;
    const session = await loginDiamondAtelier(
      { username: 'u', password: 'secret-pass' },
      {
        fetchImpl: async (_url, init) => {
          sent = JSON.parse(String(init?.body));
          return json({ result: 'tok', party_code: 42, party_role: 'CUSTOMER', party_rate: 0 });
        },
      },
    );
    expect(sent).toEqual({ userName: 'u', password: 'secret-pass', wPartyCode: 0 });
    expect(session).toEqual({ token: 'tok', partyCode: 42, partyRole: 'CUSTOMER', partyRate: 0 });
  });

  it('refuses an empty token without echoing the response or password', async () => {
    const err = await loginDiamondAtelier(
      { username: 'u', password: 'secret-pass' },
      { fetchImpl: async () => json({ result: '', error_status: true, message: 'x' }) },
    ).catch((e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    expect(String(err)).toMatch(/login refused/);
    expect(String(err)).not.toContain('secret-pass');
  });

  it('pages until an empty Table and sends the bearer token', async () => {
    const pages = [[{ PACKET_NO: 'A' }, { PACKET_NO: 'B' }], [{ PACKET_NO: 'C' }], []];
    const seen: number[] = [];
    const inv = await fetchDiamondAtelierCertified(
      { token: 'tok', partyCode: 42, partyRole: 'CUSTOMER', partyRate: 0 },
      {
        fetchImpl: async (_url, init) => {
          expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer tok');
          const body = JSON.parse(String(init?.body));
          expect(body.PARTY_CODE).toBe(42);
          seen.push(body.PAGENO);
          return json({ Table: pages[body.PAGENO - 1] });
        },
      },
    );
    expect(seen).toEqual([1, 2, 3]);
    expect(inv.rows.map((r) => r.PACKET_NO)).toEqual(['A', 'B', 'C']);
    expect(inv).toMatchObject({ pages: 2, stoppedBecause: 'empty_page', responseKeys: ['Table'] });
  });

  it('stops when the API ignores PAGENO', async () => {
    const inv = await fetchDiamondAtelierCertified(
      { token: 't', partyCode: 0, partyRole: '', partyRate: 0 },
      { fetchImpl: async () => json({ Table: [{ PACKET_NO: 'A' }] }) },
    );
    expect(inv).toMatchObject({ pages: 1, stoppedBecause: 'repeated_page' });
    expect(inv.rows).toHaveLength(1);
  });

  it('decodes a double-encoded reply', async () => {
    const pages = [[{ PACKET_NO: 'A' }], []];
    const inv = await fetchDiamondAtelierCertified(
      { token: 't', partyCode: 0, partyRole: '', partyRate: 0 },
      {
        fetchImpl: async (_url, init) => {
          const page = JSON.parse(String(init?.body)).PAGENO;
          return json(JSON.stringify({ Table: pages[page - 1] }));
        },
      },
    );
    expect(inv.rows).toEqual([{ PACKET_NO: 'A' }]);
    expect(inv.stoppedBecause).toBe('empty_page');
  });

  it('finds rows nested under data and reports other shapes', async () => {
    const nested = await fetchDiamondAtelierCertified(
      { token: 't', partyCode: 0, partyRole: '', partyRate: 0 },
      { maxPages: 1, fetchImpl: async () => json({ status: 'Success', data: JSON.stringify({ Table: [{ X: 1 }] }) }) },
    );
    expect(nested.rows).toEqual([{ X: 1 }]);
    const odd = await fetchDiamondAtelierCertified(
      { token: 't', partyCode: 0, partyRole: '', partyRate: 0 },
      { fetchImpl: async () => json('Session expired') },
    );
    expect(odd).toMatchObject({ stoppedBecause: 'unexpected_shape', rows: [] });
    expect(odd.unexpected).toContain('Session expired');
  });

  it('keeps the Table1 summary, reports progress and skips repeated stones', async () => {
    const pages = [
      [{ PACKET_NO: 'A' }, { PACKET_NO: 'B' }],
      [{ PACKET_NO: 'B' }, { PACKET_NO: 'C' }],
      [{ PACKET_NO: 'C' }],
    ];
    const progress: Array<[number, number]> = [];
    const inv = await fetchDiamondAtelierCertified(
      { token: 't', partyCode: 0, partyRole: '', partyRate: 0 },
      {
        onPage: (p) => progress.push([p.page, p.rows.length]),
        fetchImpl: async (_url, init) => {
          const page = JSON.parse(String(init?.body)).PAGENO;
          return json({ Table: pages[page - 1] ?? [], Table1: [{ TOTAL_PCS: 3 }] });
        },
      },
    );
    expect(inv.rows.map((r) => r.PACKET_NO)).toEqual(['A', 'B', 'C']);
    expect(inv.summary).toEqual([{ TOTAL_PCS: 3 }]);
    expect(inv.duplicateRows).toBe(2);
    // Page 3 adds nothing new, so paging stops there.
    expect(inv).toMatchObject({ pages: 2, stoppedBecause: 'repeated_page' });
    expect(progress).toEqual([[1, 2], [2, 3]]);
  });

  it('lets onPage stop the read', async () => {
    class Stop extends Error {}
    let calls = 0;
    await expect(
      fetchDiamondAtelierCertified(
        { token: 't', partyCode: 0, partyRole: '', partyRate: 0 },
        {
          onPage: () => {
            throw new Stop();
          },
          fetchImpl: async () => {
            calls++;
            return json({ Table: [{ PACKET_NO: String(calls) }] });
          },
        },
      ),
    ).rejects.toBeInstanceOf(Stop);
    expect(calls).toBe(1);
  });

  it('sends the color setting only on the color search', async () => {
    const bodies: any[] = [];
    const fetchImpl = async (_url: string, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)));
      return json({ Table: [] });
    };
    const session = { token: 't', partyCode: 0, partyRole: '', partyRate: 0 };
    await fetchDiamondAtelierCertified(session, { fetchImpl });
    await fetchDiamondAtelierCertified(session, { fetchImpl, search: 'color' });
    expect(bodies[0]).not.toHaveProperty('coloR_DESC');
    expect(bodies[1]).toMatchObject({ coloR_DESC: 'a', icolor_desc: '' });
  });

  it('fails on an HTTP error', async () => {
    await expect(
      fetchDiamondAtelierCertified(
        { token: 't', partyCode: 0, partyRole: '', partyRate: 0 },
        { fetchImpl: async () => json({}, 401) },
      ),
    ).rejects.toThrow(/HTTP 401/);
  });

  it('profiles fields', () => {
    const p = profileRows([{ LAB: 'IGI', WGT: 1.01 }, { LAB: 'GIA', WGT: '' }]);
    expect(p.find((f) => f.field === 'LAB')).toMatchObject({ filled: 2, values: { IGI: 1, GIA: 1 } });
    expect(p.find((f) => f.field === 'WGT')).toMatchObject({ filled: 1, types: ['number'] });
  });
});

describe('public artifact safety', () => {
  it('drops cost, discount, seller and memo fields and keeps grading fields', () => {
    const row = { PACKET_NO: 'X-1', SHAPE: 'Round', REPORT_DATE: '01/01/2026', RATE: 1, NET_RATE: 2, NET_VALUE: 3, DISC_PER: 4, NAME: 'a', SELLER_NAME: 'b', MEMO_NO: 5, MEMO_DATE: 'c' };
    expect(withoutPrivateFields([row])).toEqual([{ PACKET_NO: 'X-1', SHAPE: 'Round', REPORT_DATE: '01/01/2026' }]);
  });

  it('never uploads the stones file, which holds supplier cost', () => {
    const workflow = readFileSync(new URL('../../.github/workflows/diamond-atelier-probe.yml', import.meta.url), 'utf8');
    const upload = workflow.slice(workflow.indexOf('actions/upload-artifact'));
    expect(upload).toContain('diamond-atelier-probe.json');
    expect(upload).not.toContain('stones');
  });
});
