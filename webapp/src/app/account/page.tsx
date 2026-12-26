'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Alert, Button, Card, CardBody, Field, Input } from '@/components/ui';

interface Status {
  plan: string;
  download: number;
  upload: number;
  state: 'not started' | 'active' | 'ended';
  remaining: number;
}

function timeLeft(seconds: number): string {
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.ceil((seconds % 3600) / 60);
  return [d && `${d} d`, h && `${h} h`, `${m} min`].filter(Boolean).join(' ');
}

export default function AccountPage() {
  const [code, setCode] = useState('');
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const check = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    setStatus(null);
    try {
      const res = await fetch('/api/vouchers/status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code }),
      });
      const data = await res.json();
      if (res.ok) setStatus(data);
      else setError(data.error || 'Could not check this code');
    } catch {
      setError('Connection failed. Please try again.');
    }
    setBusy(false);
  };

  return (
    <div className="min-h-screen flex items-center justify-center px-5 py-10">
      <div className="w-full max-w-md">
        <Card>
          <CardBody className="space-y-5">
            <h1 className="text-2xl font-bold">My plan</h1>
            <form onSubmit={check} className="space-y-3">
              <Field label="Your code">
                <Input value={code} onChange={e => setCode(e.target.value.toUpperCase())} placeholder="123456@7890" autoComplete="off" />
              </Field>
              <Button type="submit" className="w-full" disabled={busy || !code.trim()}>
                {busy ? 'Checking…' : 'Check'}
              </Button>
            </form>
            {error && <Alert tone="danger">{error}</Alert>}
            {status && (
              <div className="bg-slate-900/60 border border-[var(--border)] rounded-lg p-4 text-sm space-y-1.5">
                <p className="capitalize font-semibold">{status.plan} plan</p>
                <p>
                  {status.state === 'active' && `Active, ${timeLeft(status.remaining)} left`}
                  {status.state === 'not started' && `Not started yet (${timeLeft(status.remaining)})`}
                  {status.state === 'ended' && 'Ended'}
                </p>
                <p className="text-slate-400">
                  {status.download / 1024} Mbps down · {status.upload / 1024} Mbps up
                </p>
              </div>
            )}
            <Link href="/#plans" className="block text-center text-sm text-cyan-400 hover:text-cyan-300">
              Buy a plan
            </Link>
          </CardBody>
        </Card>
      </div>
    </div>
  );
}
