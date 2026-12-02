import {useMutation, useQuery, useQueryClient} from '@tanstack/react-query';
import {useState} from 'react';

import {formatPrice} from '../../lib/booking';
import {parseOutcode} from '../../lib/delivery';
import type {DeliveryAreaRow} from '../../lib/types';
import {api, ApiError, read} from '../api';
import {ConfirmButton} from '../confirm';
import {manageDeliveryQuery} from '../queries';
import {ErrorNote} from '../shared';
import {Button, Field, rules, useForm} from '../ui';

const money = (what: string) => [
  rules.required(`Enter ${what}, like 2.50 or 0.`),
  rules.pattern(/^\d{1,4}(\.\d{1,2})?$/, 'Use pounds and pence, like 2.50 or 15.'),
  (value: string) => (Number(value) > 1000 ? 'Keep it under £1000.' : null),
];

/** The SAME limits `src/server/routes/delivery.ts` enforces. */
const RULES = {
  outcode: [
    rules.required('Enter the first half of a postcode, like BS2.'),
    (value: string) => (parseOutcode(value) ? null : 'Enter the first half of a postcode, like BS2 or BS16.'),
  ],
  label: [rules.maxLength(60)],
  fee: money('a delivery fee'),
  minimum: money('a minimum order'),
};
const EMPTY = {outcode: '', label: '', fee: '', minimum: '', active: true};

const toPence = (price: string) => Math.round(Number(price) * 100);
const toPounds = (pence: number) => (pence % 100 === 0 ? String(pence / 100) : (pence / 100).toFixed(2));

/** Holders of `site:delivery:manage`: the postcode districts we deliver to, each with its fee and minimum order. */
export function DeliveryAreas() {
  const queryClient = useQueryClient();
  const data = useQuery(manageDeliveryQuery);
  const refresh = () => queryClient.invalidateQueries({queryKey: ['delivery']});
  const areas = data.data?.areas ?? [];
  const [editing, setEditing] = useState<number | 'new' | null>(null);
  const form = useForm(EMPTY, RULES);
  const close = () => {
    setEditing(null);
    form.reset();
  };

  const save = useMutation({
    mutationFn: (values: typeof EMPTY) => {
      const json = {
        outcode: values.outcode,
        label: values.label,
        feeCents: toPence(values.fee),
        minOrderCents: toPence(values.minimum),
        active: values.active,
      };
      return editing === 'new'
        ? read<{area: DeliveryAreaRow}>(api.delivery.manage.areas.$post({json}))
        : read<{area: DeliveryAreaRow}>(api.delivery.manage.areas[':id'].$patch({param: {id: String(editing)}, json}));
    },
    onSuccess: () => {
      close();
      return refresh();
    },
    onError: (error: Error) => {
      const fields = error instanceof ApiError ? error.fields : {};
      form.setServerErrors({
        ...(fields.outcode ? {outcode: fields.outcode} : {}),
        ...(fields.label ? {label: fields.label} : {}),
        ...(fields.feeCents ? {fee: fields.feeCents} : {}),
        ...(fields.minOrderCents ? {minimum: fields.minOrderCents} : {}),
      });
    },
  });
  const toggle = useMutation({
    mutationFn: (area: DeliveryAreaRow) =>
      read(api.delivery.manage.areas[':id'].$patch({param: {id: String(area.id)}, json: {active: !area.active}})),
    onSettled: refresh,
  });
  const remove = useMutation({
    mutationFn: (id: number) => read(api.delivery.manage.areas[':id'].$delete({param: {id: String(id)}})),
    onSettled: refresh,
  });
  const busyId = (toggle.isPending && toggle.variables?.id) || (remove.isPending && remove.variables) || null;

  const startNew = () => {
    form.reset(EMPTY);
    save.reset();
    setEditing('new');
  };

  return (
    <div className="app-page">
      <div className="app-page-head">
        <div>
          <h2>Delivery areas</h2>
          <p className="muted">
            The postcode districts we deliver to, each with its own fee and minimum order. A customer whose postcode isn’t on this
            list can’t order. Pause an area to stop orders there for a while.
          </p>
        </div>
        {editing === null && <Button onClick={startNew}>Add an area</Button>}
      </div>

      {editing !== null && (
        <form className="app-card form-card" onSubmit={form.submit(values => save.mutate(values))} noValidate>
          <h3>{editing === 'new' ? 'New area' : 'Edit area'}</h3>
          <div className="form-grid">
            <Field id="f-outcode" label="Postcode district" hint="The first half of the postcode: BS2, BS16." error={form.error('outcode')}>
              <input {...form.field('outcode')} placeholder="BS2" autoComplete="off" autoCapitalize="characters" />
            </Field>
            <Field id="f-label" label="Name for customers" optional hint="Like ‘St Pauls, Montpelier’." error={form.error('label')}>
              <input {...form.field('label')} placeholder="St Pauls, Montpelier" autoComplete="off" />
            </Field>
            <Field id="f-fee" label="Delivery fee (£)" error={form.error('fee')}>
              <input {...form.field('fee')} inputMode="decimal" placeholder="2.50" />
            </Field>
            <Field id="f-minimum" label="Minimum order (£)" hint="Food only, before the fee." error={form.error('minimum')}>
              <input {...form.field('minimum')} inputMode="decimal" placeholder="15" />
            </Field>
            <div className="full">
              <label className="check-row" htmlFor="f-active">
                <input id="f-active" type="checkbox" checked={form.values.active} onChange={e => form.set('active', e.target.checked)} />
                Taking orders for this area now
              </label>
            </div>
          </div>
          {save.error && <ErrorNote error={save.error} />}
          <div className="actions">
            <Button type="submit" pending={save.isPending} pendingLabel="Saving…">
              {editing === 'new' ? 'Add area' : 'Save changes'}
            </Button>
            <Button variant="ghost" onClick={close} disabled={save.isPending}>
              Cancel
            </Button>
          </div>
        </form>
      )}

      <section className="app-card">
        {data.error ? (
          <ErrorNote error={data.error} />
        ) : data.isPending ? (
          <p className="muted">Loading…</p>
        ) : areas.length === 0 ? (
          <div className="app-empty">
            <p className="muted">No delivery areas yet, so nobody can order. Add the districts your drivers cover.</p>
            {editing === null && <Button onClick={startNew}>Add an area</Button>}
          </div>
        ) : (
          <div className="table-scroll">
            <table className="app-table">
              <thead>
                <tr>
                  <th>District</th>
                  <th>Fee</th>
                  <th>Minimum order</th>
                  <th>Status</th>
                  <th>
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {areas.map(area => {
                  const busy = busyId === area.id;
                  return (
                    <tr key={area.id} aria-busy={busy || undefined}>
                      <td>
                        <strong>{area.outcode}</strong>
                        {area.label && <div className="muted small">{area.label}</div>}
                      </td>
                      <td>{formatPrice(area.feeCents)}</td>
                      <td>{formatPrice(area.minOrderCents)}</td>
                      <td>
                        <span className={`status-chip ${area.active ? 'status-confirmed' : 'status-cancelled'}`}>
                          {area.active ? 'Delivering' : 'Paused'}
                        </span>
                      </td>
                      <td>
                        <div className="row-actions">
                          <Button
                            variant="ghost"
                            size="sm"
                            pending={toggle.isPending && toggle.variables?.id === area.id}
                            pendingLabel="Saving…"
                            disabled={busy}
                            onClick={() => toggle.mutate(area)}>
                            {area.active ? 'Pause' : 'Resume'}
                          </Button>
                          <Button
                            variant="link"
                            size="sm"
                            disabled={busy || editing !== null}
                            onClick={() => {
                              form.reset({
                                outcode: area.outcode,
                                label: area.label,
                                fee: toPounds(area.feeCents),
                                minimum: toPounds(area.minOrderCents),
                                active: area.active,
                              });
                              save.reset();
                              setEditing(area.id);
                            }}>
                            Edit
                          </Button>
                          <ConfirmButton
                            question={`Stop delivering to ${area.outcode}?`}
                            confirmLabel="Yes, delete"
                            pendingLabel="Deleting…"
                            pending={remove.isPending && remove.variables === area.id}
                            disabled={busy}
                            onConfirm={() => remove.mutate(area.id)}>
                            Delete
                          </ConfirmButton>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {(toggle.error || remove.error) && <ErrorNote error={(toggle.error ?? remove.error)!} />}
      </section>
    </div>
  );
}
