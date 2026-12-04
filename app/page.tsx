'use client';

import { useEffect, useState } from 'react';

type Account = {
  displayName: string;
  email: string;
  country: string;
  department: string;
  title: string;
  accountBlocked: boolean;
  licenses: string[];
  syncedAt: string;
};

type SyncStatus = { status?: string; attemptedAt?: string; completedAt?: string; totalRecords?: number; errorMessage?: string } | null;

export default function Home() {
  const [query, setQuery] = useState('');
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [sync, setSync] = useState<SyncStatus>(null);
  const [loading, setLoading] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const refreshSync = () => fetch('/api/sync/status').then((response) => response.json()).then((body) => setSync(body.data)).catch(() => undefined);
    refreshSync();
    const timer = window.setInterval(refreshSync, 60_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, []);

  async function search() {
    if (query.trim().length < 2) return;
    setLoading(true);
    try {
      const response = await fetch(`/api/accounts?q=${encodeURIComponent(query.trim())}`);
      const body = await response.json();
      setAccounts(body.data ?? []);
    } finally {
      setLoading(false);
    }
  }

  const lastSync = sync?.completedAt || sync?.attemptedAt;
  const nextSync = lastSync ? new Date(new Date(lastSync).getTime() + 3 * 60 * 60 * 1000) : null;
  const remainingMs = nextSync ? Math.max(0, nextSync.getTime() - now) : 0;
  const remainingHours = Math.floor(remainingMs / 3_600_000);
  const remainingMinutes = Math.floor((remainingMs % 3_600_000) / 60_000);
  const remainingSeconds = Math.floor((remainingMs % 60_000) / 1_000);

  return (
    <main>
      <header className="brand-header">
        <span className="logo-frame"><img src="/concentrix-logo.png" alt="Concentrix" className="brand-logo" /></span>
        <div><strong>License Lookup</strong><span>Internal directory</span></div>
      </header>
      <nav className="tool-nav"><a className="active" href="/">License Lookup</a><a href="/vlan">VLAN Converter</a></nav>
      <div className="background-scene" aria-hidden="true">
        <span className="star star-one" /><span className="star star-two" /><span className="star star-three" /><span className="star star-four" />
        <span className="shooting-star shooting-one" /><span className="shooting-star shooting-two" />
        <span className="cloud cloud-one" /><span className="cloud cloud-two" /><span className="cloud cloud-three" />
        <span className="wave wave-one" /><span className="wave wave-two" /><span className="wave wave-three" />
        <span className="plane-trail trail-one" /><span className="paper-plane plane-one">✈</span>
        <span className="plane-trail trail-two" /><span className="paper-plane plane-two">✈</span>
        <span className="plane-trail trail-three" /><span className="paper-plane plane-three">✈</span>
      </div>
      <h1>License Lookup Tool</h1>
      <p className="muted">Check Microsoft 365 license information for company accounts.</p>
      <div className="search">
        <input value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => event.key === 'Enter' && search()} placeholder="Enter a name or email..." />
        <button onClick={search} disabled={loading}>{loading ? 'Searching...' : 'Search'}</button>
      </div>
      <div className="status">
        {(sync?.completedAt || sync?.attemptedAt) ? `Last sync: ${new Date(sync.completedAt || sync.attemptedAt!).toLocaleString('en-US')}` : 'No synchronization data available.'}
        {sync?.status && ` · Status: ${sync.status}`}
      </div>
      {nextSync && <div className="next-sync">Next automatic sync: <strong>{nextSync.toLocaleString('en-US')}</strong> <span>· {remainingHours}h {remainingMinutes}m {remainingSeconds}s remaining</span></div>}
      {accounts.map((account) => (
        <article className="card" key={account.email}>
          <h2>{account.displayName}</h2>
          <div className="muted">{account.email}</div>
          <div className="grid">
            <div><strong>Department:</strong> {account.department || '-'}</div>
            <div><strong>Job title:</strong> {account.title || '-'}</div>
            <div><strong>Status:</strong> {account.accountBlocked ? 'Blocked' : 'Active'}</div>
          </div>
          <div className={`license-summary ${account.licenses.some((license) => !/^unlicensed$/i.test(license.trim())) ? 'has-license' : 'no-license'}`}>
            <div className="license-status-title"><span className="license-status-dot" />{account.licenses.some((license) => !/^unlicensed$/i.test(license.trim())) ? 'Licensed' : 'No license'}</div>
            <div className="license-list">{account.licenses.filter((license) => !/^unlicensed$/i.test(license.trim())).length ? account.licenses.filter((license) => !/^unlicensed$/i.test(license.trim())).map((license) => <span className="license" key={license}>{license}</span>) : <span className="unlicensed">Unlicensed</span>}</div>
          </div>
        </article>
      ))}
      {query.length >= 2 && !loading && accounts.length === 0 && <p className="muted">No matching account found.</p>}
    </main>
  );
}
