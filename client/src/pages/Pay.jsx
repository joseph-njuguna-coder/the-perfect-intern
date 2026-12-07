
import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../lib/api.js';
import { useApi } from '../lib/useApi.js';
import { useAuth } from '../context/AuthContext.jsx';
import Field from '../components/Field.jsx';

const POLL_MS = 3000;
const GIVE_UP_MS = 3 * 60 * 1000;

export default function Pay() {
  const [params] = useSearchParams();
  const internship = params.get('internship');
  const back = internship ? `/internships/${internship}` : '/internships';

  const { user, loading, refresh } = useAuth();
  const settings = useApi('/public/settings');

  const fee = settings.data?.accessFee ?? 199;
  const paystackEnabled = settings.data?.paystackEnabled === true;

  const [provider, setProvider] = useState('mpesa');
  const [phone, setPhone] = useState('');
  const [phase, setPhase] = useState('form');
  const [payment, setPayment] = useState(null);
  const [st, setSt] = useState({ busy: false, error: '', fields: {} });

  useEffect(() => {
    setProvider(paystackEnabled ? 'paystack' : 'mpesa');
  }, [paystackEnabled]);

  const started = useRef(0);

  useEffect(() => {
    if (user?.phone && !phone) {
      setPhone(`0${user.phone.slice(3)}`);
    }
  }, [user]); // eslint-disable-line react-hooks/exhaustive-deps

  // Poll the backend for M-Pesa payment confirmation.
  useEffect(() => {
    if (phase !== 'waiting' || !payment) return undefined;

    const t = setInterval(async () => {
      try {
        const d = await api(`/payments/${payment.id}/status`);
        setPayment(d.payment);

        if (d.payment.status === 'success') {
          await refresh();
          setPhase('success');
        } else if (['failed', 'cancelled'].includes(d.payment.status)) {
          setPhase('failed');
        } else if (Date.now() - started.current > GIVE_UP_MS) {
          setPhase('slow');
        }
      } catch {
        // Keep polling if a temporary network error occurs.
      }
    }, POLL_MS);

    return () => clearInterval(t);
  }, [phase, payment?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (loading) return null;

  const Shell = ({ children }) => (
    <div className="container-x max-w-lg py-14">
      <h1 className="text-3xl font-extrabold">Activate application access</h1>
      <div className="mt-8 rounded-2xl border border-line bg-white p-6">
        {children}
      </div>
    </div>
  );

  if (!user) {
    return (
      <Shell>
        <p className="text-sm text-slate2">Sign in to pay and apply.</p>
        <Link
          to="/login"
          state={{ from: `/pay${internship ? `?internship=${internship}` : ''}` }}
          className="btn-primary mt-5 w-full"
        >
          Sign in
        </Link>
      </Shell>
    );
  }

  if (user.role !== 'intern') {
    return (
      <Shell>
        <p className="text-sm text-slate2">
          Only intern accounts pay the application-access fee.
        </p>
      </Shell>
    );
  }

  if (user.accessActivated && phase !== 'success') {
    return (
      <Shell>
        <p className="font-semibold text-brand-700">
          Application access is already active.
        </p>
        <Link to={back} className="btn-primary mt-5 w-full">
          {internship ? 'Continue to the internship' : 'Browse internships'}
        </Link>
      </Shell>
    );
  }

  async function pay(e) {
    e.preventDefault();

    if (provider === 'paystack' && !paystackEnabled) {
      setSt({
        busy: false,
        error: 'Paystack is currently unavailable. Please select M-Pesa.',
        fields: {},
      });
      return;
    }

    setSt({ busy: true, error: '', fields: {} });

    try {
      const body = provider === 'paystack'
        ? { provider: 'paystack' }
        : { provider: 'mpesa', phone };

      const d = await api('/payments/initiate', {
        method: 'POST',
        body,
      });

      if (provider === 'paystack') {
        if (!d.authorizationUrl) {
          throw new Error('Unable to start Paystack checkout. Please try again.');
        }

        // Redirect to Paystack's hosted checkout page.
        window.location.assign(d.authorizationUrl);
        return;
      }

      started.current = Date.now();
      setPayment(d.payment);
      setPhase('waiting');
      setSt({ busy: false, error: '', fields: {} });
    } catch (err) {
      if (err.code === 'ALREADY_ACTIVE') {
        await refresh();
        return;
      }

      setSt({
        busy: false,
        error: Object.keys(err.fields || {}).length ? '' : err.message,
        fields: err.fields || {},
      });
    }
  }

  if (phase === 'waiting') {
    return (
      <Shell>
        <p className="font-display text-xl font-bold">Check your phone</p>

        <p className="mt-2 text-sm text-slate2" aria-live="polite">
          We sent an M-Pesa prompt for{' '}
          <strong className="text-ink">KSh {payment.amount}</strong> to{' '}
          <strong className="text-ink">{payment.phone}</strong>.
          Enter your M-Pesa PIN to approve it. This page updates automatically.
        </p>

        <div className="mt-5 h-1.5 overflow-hidden rounded-full bg-paper">
          <div className="h-full w-1/3 animate-pulse rounded-full bg-brand" />
        </div>

        <p className="mt-4 text-xs text-slate2">
          Do not close this page. If you already entered your PIN, we are
          waiting for Safaricom to confirm.
        </p>
      </Shell>
    );
  }

  if (phase === 'success') {
    return (
      <Shell>
        <p className="font-display text-xl font-bold text-brand-700">
          Payment confirmed
        </p>

        <p className="mt-2 text-sm text-slate2">
          Application access is now active on your account.
          {payment?.provider === 'paystack'
            ? ' Your Paystack payment has been verified.'
            : (
              <>
                {' '}M-Pesa code:{' '}
                <span className="font-mono">
                  {payment?.mpesaReceipt || 'being finalised'}
                </span>.
              </>
            )}
        </p>

        <Link to={back} className="btn-primary mt-5 w-full">
          {internship ? 'Continue to the internship' : 'Browse internships'}
        </Link>

        {payment && (
          <Link
            to={`/dashboard/payments/${payment.id}`}
            className="btn-outline mt-3 w-full"
          >
            View receipt
          </Link>
        )}
      </Shell>
    );
  }

  if (phase === 'slow') {
    return (
      <Shell>
        <p className="font-display text-xl font-bold">
          Still waiting for confirmation
        </p>

        <p className="mt-2 text-sm text-slate2">
          We have not received confirmation from Safaricom yet. If money left
          your account, access will activate automatically once the payment
          is confirmed. You can check progress under Payments.
        </p>

        <Link to="/dashboard/payments" className="btn-primary mt-5 w-full">
          View payments
        </Link>
      </Shell>
    );
  }

  if (phase === 'failed') {
    return (
      <Shell>
        <p className="font-display text-xl font-bold text-red-700">
          {payment?.status === 'cancelled'
            ? 'Payment cancelled'
            : 'Payment did not go through'}
        </p>

        <p className="mt-2 text-sm text-slate2">
          {payment?.resultDesc ||
            'No money was taken and access has not been activated.'}
        </p>

        <button
          className="btn-primary mt-5 w-full"
          onClick={() => {
            setPhase('form');
            setPayment(null);
          }}
        >
          Try again
        </button>

        <Link to={back} className="btn-outline mt-3 w-full">
          Back
        </Link>
      </Shell>
    );
  }

  return (
    <Shell>
      <p className="text-sm text-slate2">One-time access fee</p>
      <p className="font-display text-4xl font-extrabold">KSh {fee}</p>

      <ul className="mt-4 space-y-2 text-sm text-slate2">
        <li>Pay once, then apply to as many internships as you like.</li>
        <li>Choose M-Pesa or Paystack at checkout.</li>
        <li>Access activates only after the payment is verified.</li>
        <li>Payment does not guarantee an interview, placement or employment.</li>
        <li>
          The access fee is not refunded if an application is unsuccessful,
          because companies make the final decision.
        </li>
      </ul>

      <form onSubmit={pay} className="mt-6 space-y-4" noValidate>
        <div>
          <p className="mb-3 text-sm font-semibold text-ink">
            Choose payment method
          </p>

          <div className="space-y-3">
            <label className="flex cursor-pointer items-center gap-3 rounded-xl border border-line p-4">
              <input
                type="radio"
                name="provider"
                value="mpesa"
                checked={provider === 'mpesa'}
                onChange={() => setProvider('mpesa')}
              />
              <span>
                <span className="block font-semibold text-ink">M-Pesa</span>
                <span className="block text-xs text-slate2">
                  Receive an STK Push prompt on your phone
                </span>
              </span>
            </label>

            {paystackEnabled && (
              <label className="flex cursor-pointer items-center gap-3 rounded-xl border border-line p-4">
                <input
                  type="radio"
                  name="provider"
                  value="paystack"
                  checked={provider === 'paystack'}
                  onChange={() => setProvider('paystack')}
                />
                <span>
                  <span className="block font-semibold text-ink">Paystack</span>
                  <span className="block text-xs text-slate2">
                    Continue to secure Paystack checkout
                  </span>
                </span>
              </label>
            )}
          </div>
        </div>

        {provider === 'mpesa' && (
          <Field
            label="M-Pesa phone number"
            name="phone"
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            hint="The Safaricom number that will receive the prompt"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            error={st.fields.phone}
          />
        )}

        {st.error && (
          <p
            role="alert"
            className="rounded-lg bg-red-50 p-3 text-sm font-medium text-red-700"
          >
            {st.error}
          </p>
        )}

        <button className="btn-primary w-full" disabled={st.busy}>
          {st.busy
            ? 'Please waitâ€¦'
            : provider === 'paystack'
              ? `Continue to Paystack â€” KSh ${fee}`
              : `Pay KSh ${fee} with M-Pesa`}
        </button>
      </form>

      <Link to={back} className="btn-outline mt-3 w-full">
        Not now
      </Link>
    </Shell>
  );
}

