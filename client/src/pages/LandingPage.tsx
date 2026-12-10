import { ArrowRight, CheckCircle2, FileLock2, History, Lock, ShieldCheck, Zap } from 'lucide-react';
import { Link } from 'react-router-dom';
import { PublicLayout } from '../layouts/PublicLayout';

const pillars = [
  {
    icon: Lock,
    title: 'Strict Server-Side RBAC',
    description:
      'Every preview, download, share, and revocation checks PostgreSQL directly at request time—zero cached claims or frontend-only checks.',
  },
  {
    icon: Zap,
    title: 'Immediate Revocation',
    description:
      'Revoking a recipient takes effect immediately across all endpoints, invalidating future preview and download requests on commit.',
  },
  {
    icon: FileLock2,
    title: 'Private Object Storage',
    description:
      'Documents are stored in private Cloudflare R2 storage with random UUID keys and streamed exclusively through authenticated endpoints.',
  },
  {
    icon: History,
    title: 'Tamper-Evident Audit Chain',
    description:
      'Every login, upload, view, download, share, revoke, and delete is SHA-256 hash-chained and protected by PostgreSQL append-only triggers.',
  },
];

export function LandingPage() {
  return (
    <PublicLayout>
      <section className="relative overflow-hidden bg-gradient-to-b from-indigo-50/70 via-white to-white py-16 sm:py-24">
        <div className="mx-auto max-w-7xl px-4 sm:px-6">
          <div className="mx-auto max-w-3xl text-center">
            <div className="inline-flex items-center gap-2 rounded-full border border-indigo-200 bg-white px-3.5 py-1 text-xs font-semibold text-indigo-800 shadow-xs mb-6">
              <ShieldCheck className="h-4 w-4 text-indigo-600" />
              Zero-Trust Document Security Platform
            </div>
            <h1 className="text-4xl font-extrabold tracking-tight text-indigo-950 sm:text-5xl">
              Your Documents. Your Control. Your Trust.
            </h1>
            <p className="mt-5 text-base text-slate-600 sm:text-lg leading-relaxed">
              VaultSecure enforces owner-controlled document sharing, strict server-side VIEW vs.
              DOWNLOAD permissions, instant revocation, and cryptographically verifiable audit logs.
            </p>
            <div className="mt-8 flex flex-wrap items-center justify-center gap-4">
              <Link
                to="/register"
                className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-6 py-3 text-sm font-semibold text-white shadow-sm hover:bg-indigo-700 transition-colors"
              >
                Create Secure Account
                <ArrowRight className="h-4 w-4" />
              </Link>
              <Link
                to="/login"
                className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-6 py-3 text-sm font-semibold text-slate-800 hover:bg-slate-50 transition-colors"
              >
                Sign In to Vault
              </Link>
            </div>
          </div>

          <div className="mt-16 grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
            {pillars.map((pillar) => {
              const Icon = pillar.icon;
              return (
                <div
                  key={pillar.title}
                  className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs"
                >
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-50 text-indigo-700 mb-4">
                    <Icon className="h-5 w-5" />
                  </div>
                  <h2 className="text-base font-bold text-indigo-950">{pillar.title}</h2>
                  <p className="mt-2 text-sm text-slate-600 leading-relaxed">{pillar.description}</p>
                </div>
              );
            })}
          </div>

          <div className="mt-14 rounded-2xl border border-slate-200 bg-slate-50 p-6 sm:p-8">
            <h3 className="text-sm font-bold uppercase tracking-wider text-indigo-900">
              Built for Security Verification
            </h3>
            <div className="mt-4 grid gap-3 sm:grid-cols-3 text-sm text-slate-700">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                Argon2id + HTTP-only session cookies
              </div>
              <div className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                Session-bound CSRF &amp; rate limiting
              </div>
              <div className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                Magic-byte upload validation
              </div>
            </div>
          </div>
        </div>
      </section>
    </PublicLayout>
  );
}
