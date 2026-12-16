import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSocket } from 'node:dgram';
import type { AddressInfo } from 'node:net';
import { authoritativeServer, hasARecord, readyCheck } from '../src/pub/ready.ts';

// A local DNS server over UDP: A and NS answers from a table; any other name → NXDOMAIN; refuse → REFUSED for all.
interface FakeDns {
  server: string;
  asked: string[];
  a: Map<string, string>;
  ns: Map<string, string>;
  refuse: boolean;
  close(): Promise<void>;
}

const encodeName = (name: string): Buffer =>
  Buffer.concat([...name.split('.').map((l) => Buffer.concat([Buffer.from([l.length]), Buffer.from(l)])), Buffer.from([0])]);

async function fakeDns(): Promise<FakeDns> {
  const sock = createSocket('udp4');
  const d: FakeDns = { server: '', asked: [], a: new Map(), ns: new Map(), refuse: false, close: async () => undefined };
  sock.on('message', (q, from) => {
    const labels: string[] = [];
    let i = 12;
    while (q[i] !== 0) {
      labels.push(q.subarray(i + 1, i + 1 + q[i]).toString());
      i += q[i] + 1;
    }
    const qEnd = i + 5;
    const name = labels.join('.').toLowerCase();
    const type = q.readUInt16BE(i + 1);
    d.asked.push(`${type === 2 ? 'NS' : 'A'} ${name}`);
    const answers: Buffer[] = [];
    const rr = (rtype: number, data: Buffer) => {
      const h = Buffer.alloc(12);
      h.writeUInt16BE(0xc00c, 0);
      h.writeUInt16BE(rtype, 2);
      h.writeUInt16BE(1, 4);
      h.writeUInt32BE(60, 6);
      h.writeUInt16BE(data.length, 10);
      answers.push(h, data);
    };
    if (!d.refuse && type === 1 && d.a.has(name)) rr(1, Buffer.from(d.a.get(name)!.split('.').map(Number)));
    if (!d.refuse && type === 2 && d.ns.has(name)) rr(2, encodeName(d.ns.get(name)!));
    const head = Buffer.alloc(12);
    q.copy(head, 0, 0, 2);
    const rcode = d.refuse ? 5 : answers.length ? 0 : 3;
    head.writeUInt16BE(0x8180 | rcode, 2);
    head.writeUInt16BE(1, 4);
    head.writeUInt16BE(answers.length / 2, 6);
    sock.send(Buffer.concat([head, q.subarray(12, qEnd), ...answers]), from.port, from.address);
  });
  await new Promise<void>((resolve) => sock.bind(0, '127.0.0.1', resolve));
  d.server = `127.0.0.1:${(sock.address() as AddressInfo).port}`;
  d.close = () => new Promise((resolve) => sock.close(() => resolve()));
  return d;
}

const HOST = 'quiet-river-1234.trycloudflare.com';

test('ready only when the edge answers 204 and the authoritative server has the A record, in the same round', async () => {
  const state = { edge: false, dns: false };
  const asked: string[] = [];
  const ready = readyCheck({
    edge: async (h) => { asked.push(`edge ${h}`); return state.edge; },
    dns: async (h) => { asked.push(`dns ${h}`); return state.dns; },
  });
  assert.equal(await ready(HOST), false);
  state.edge = true;
  assert.equal(await ready(HOST), false, 'edge alone is not enough (Meta resolves the name)');
  state.edge = false;
  state.dns = true;
  assert.equal(await ready(HOST), false, 'the record alone is not enough');
  state.edge = true;
  assert.equal(await ready(HOST), true);
  assert.ok(asked.every((a) => a.endsWith(HOST)));
});

test('hasARecord asks the given server directly: found → true; NXDOMAIN, REFUSED → false', async (t) => {
  const dns = await fakeDns();
  t.after(() => dns.close());
  assert.equal(await hasARecord(HOST, dns.server), false);
  dns.a.set(HOST, '104.16.0.1');
  assert.equal(await hasARecord(HOST, dns.server), true);
  dns.refuse = true;
  assert.equal(await hasARecord(HOST, dns.server), false);
  assert.deepEqual(dns.asked, [`A ${HOST}`, `A ${HOST}`, `A ${HOST}`]);
});

test('authoritativeServer: NS of trycloudflare.com via the public resolver, its IP; lookup fails → 1.1.1.1', async (t) => {
  const dns = await fakeDns();
  t.after(() => dns.close());
  dns.refuse = true;
  assert.equal(await authoritativeServer([dns.server]), '1.1.1.1');
  dns.refuse = false;
  dns.ns.set('trycloudflare.com', 'ns1.example-dns.test');
  dns.a.set('ns1.example-dns.test', '192.0.2.53');
  assert.equal(await authoritativeServer([dns.server]), '192.0.2.53');
  assert.deepEqual(dns.asked.slice(-2), ['NS trycloudflare.com', 'A ns1.example-dns.test']);
});
