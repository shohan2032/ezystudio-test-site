import {useMutation, useQuery, useQueryClient} from '@tanstack/react-query';
import {useEffect, useRef, useState} from 'react';

import type {EmailTestSend} from '../../lib/types';
import {api, read} from '../api';
import {emailTestsQuery} from '../queries';
import {ErrorNote, useMe, when} from '../shared';
import {Button, Field, rules, useForm} from '../ui';

/** The SAME rule `src/server/routes/email-test.ts` checks. */
const RULES = {
  to: [rules.required('Enter the address to send the test to.'), rules.email(), rules.maxLength(254)],
};

const STATUS_LABEL: Record<string, string> = {sending: 'Sending', accepted: 'Sent', failed: 'Not sent'};
const STATUS_CLASS: Record<string, string> = {sending: 'requested', accepted: 'accepted', failed: 'declined'};

/** Holders of `site:email:test`: send a fixed test email and see whether the platform took it. */
export function EmailTest() {
  const queryClient = useQueryClient();
  const me = useMe();
  const list = useQuery(emailTestsQuery);
  const form = useForm({to: ''}, RULES);
  // One key per press of Send: a retry of that press sends under the same key, never twice.
  const pressKey = useRef<string | null>(null);
  const [result, setResult] = useState<EmailTestSend | null>(null);

  // Start with the signed-in person's own address, when they have one (the owner has none here).
  const ownEmail = me.data?.viewer?.email ?? '';
  useEffect(() => {
    if (ownEmail && !form.values.to) form.set('to', ownEmail);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ownEmail]);

  const send = useMutation({
    mutationFn: (values: {to: string}) => {
      pressKey.current ??= crypto.randomUUID();
      return read<{send: EmailTestSend}>(api['email-test'].$post({json: {to: values.to, requestKey: pressKey.current}}));
    },
    onSuccess: data => {
      pressKey.current = null;
      setResult(data.send);
      return queryClient.invalidateQueries({queryKey: ['email-test']});
    },
    onError: (error: Error & {fields?: Record<string, string>}) => {
      if (error.fields?.to) form.setServerErrors({to: error.fields.to});
    },
  });

  const rows = list.data?.sends ?? [];

  return (
    <div className="app-page">
      <div className="app-page-head">
        <div>
          <h2>Email test</h2>
          <p className="muted">
            Send a short test email from this app to check that its email works. Send it only to an address you own. The words are
            fixed: “Test email from Fennel &amp; Fig”.
          </p>
        </div>
      </div>

      <form className="app-card form-card" onSubmit={form.submit(values => send.mutate(values))} noValidate>
        <h3>Send a test email</h3>
        <div className="form-grid">
          <div className="full">
            <Field id="f-to" label="Send it to" hint="Your own address. During the free trial, only your team’s addresses get it." error={form.error('to')}>
              <input {...form.field('to')} type="email" inputMode="email" autoComplete="email" placeholder="name@example.com" />
            </Field>
          </div>
        </div>

        {send.error && !(send.error as Error & {fields?: Record<string, string>}).fields?.to && <ErrorNote error={send.error} />}
        {result && !send.isPending && (
          <p className={result.status === 'accepted' ? 'notice' : 'notice notice-error'} role="status">
            {result.status === 'accepted'
              ? result.test
                ? `Done. This is the Preview, so nothing was really emailed to ${result.toMasked}: on the live site it would have gone.`
                : `Sent to ${result.toMasked}. It should arrive in a minute; check the spam folder too.`
              : (result.problem ?? 'The email couldn’t be sent.')}
          </p>
        )}

        <div className="actions">
          <Button type="submit" pending={send.isPending} pendingLabel="Sending…">
            Send test email
          </Button>
        </div>
      </form>

      <section className="app-card">
        <div className="app-card-head">
          <h3>Latest test emails</h3>
        </div>
        {list.error ? (
          <ErrorNote error={list.error} />
        ) : list.isPending ? (
          <p className="muted">Loading…</p>
        ) : rows.length === 0 ? (
          <div className="app-empty">
            <p className="muted">No test emails yet. Send one above to check that email works.</p>
          </div>
        ) : (
          <div className="table-scroll">
            <table className="app-table">
              <thead>
                <tr>
                  <th>Sent</th>
                  <th>To</th>
                  <th>Result</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(row => (
                  <tr key={row.id}>
                    <td>{when(row.createdAt)}</td>
                    <td>{row.toMasked}</td>
                    <td>
                      <span className={`status-chip status-${STATUS_CLASS[row.status] ?? 'requested'}`}>
                        {STATUS_LABEL[row.status] ?? row.status}
                      </span>
                      {row.test && <span className="muted small"> Preview: not really emailed</span>}
                      {row.problem && <div className="muted small">{row.problem}</div>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="muted small">
          On the live site, your dashboard’s Plugins → Email page shows every email this app sent and whether it was delivered.
        </p>
      </section>
    </div>
  );
}
