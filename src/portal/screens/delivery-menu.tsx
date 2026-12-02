import {useMutation, useQuery, useQueryClient} from '@tanstack/react-query';
import {useState} from 'react';

import {formatPrice} from '../../lib/booking';
import type {MenuCategoryRow, MenuDish} from '../../lib/types';
import {api, ApiError, read} from '../api';
import {ConfirmButton} from '../confirm';
import {manageDeliveryQuery} from '../queries';
import {ErrorNote} from '../shared';
import {Button, Field, rules, useForm} from '../ui';

/** The SAME limits `src/server/routes/delivery.ts` enforces. */
const PRICE_RULES = [
  rules.required('Enter a price, like 14.50.'),
  rules.pattern(/^\d{1,4}(\.\d{1,2})?$/, 'Use pounds and pence, like 14.50 or 9.'),
  (value: string) => (Number(value) > 1000 ? 'Keep it under £1000.' : null),
];
const DISH_RULES = {
  categoryId: [rules.required('Choose a section.')],
  name: [rules.required('Name the dish.'), rules.maxLength(100)],
  description: [rules.maxLength(300)],
  price: PRICE_RULES,
};
const SECTION_RULES = {sectionName: [rules.required('Name the section, like Mains.'), rules.maxLength(60)]};

const EMPTY_DISH = {categoryId: '', name: '', description: '', price: '', vegetarian: false, vegan: false, glutenFree: false, available: true};

const toPence = (price: string) => Math.round(Number(price) * 100);
const toPounds = (pence: number) => (pence % 100 === 0 ? String(pence / 100) : (pence / 100).toFixed(2));

/** Holders of `site:delivery:manage`: what customers can order on `/order/`. */
export function DeliveryMenu() {
  const queryClient = useQueryClient();
  const data = useQuery(manageDeliveryQuery);
  const refresh = () => queryClient.invalidateQueries({queryKey: ['delivery']});
  const categories = data.data?.categories ?? [];

  const [editing, setEditing] = useState<number | 'new' | null>(null);
  const form = useForm(EMPTY_DISH, DISH_RULES);
  const close = () => {
    setEditing(null);
    form.reset();
  };

  const saveDish = useMutation({
    mutationFn: (values: typeof EMPTY_DISH) => {
      const json = {
        categoryId: Number(values.categoryId),
        name: values.name,
        description: values.description,
        priceCents: toPence(values.price),
        vegetarian: values.vegetarian || values.vegan,
        vegan: values.vegan,
        glutenFree: values.glutenFree,
        available: values.available,
      };
      return editing === 'new'
        ? read<{dish: MenuDish}>(api.delivery.manage.dishes.$post({json}))
        : read<{dish: MenuDish}>(api.delivery.manage.dishes[':id'].$patch({param: {id: String(editing)}, json}));
    },
    onSuccess: () => {
      close();
      return refresh();
    },
    onError: (error: Error) => {
      const fields = error instanceof ApiError ? error.fields : {};
      form.setServerErrors({
        ...(fields.priceCents ? {price: fields.priceCents} : {}),
        ...(fields.name ? {name: fields.name} : {}),
        ...(fields.categoryId ? {categoryId: fields.categoryId} : {}),
      });
    },
  });
  const toggle = useMutation({
    mutationFn: (dish: MenuDish) =>
      read(api.delivery.manage.dishes[':id'].$patch({param: {id: String(dish.id)}, json: {available: !dish.available}})),
    onSettled: refresh,
  });
  const removeDish = useMutation({
    mutationFn: (id: number) => read(api.delivery.manage.dishes[':id'].$delete({param: {id: String(id)}})),
    onSettled: refresh,
  });
  const importMenu = useMutation({
    mutationFn: () => read(api.delivery.manage.import.$post()),
    onSettled: refresh,
  });
  const busyId = (toggle.isPending && toggle.variables?.id) || (removeDish.isPending && removeDish.variables) || null;

  const startNew = (categoryId?: number) => {
    form.reset({...EMPTY_DISH, categoryId: String(categoryId ?? categories[0]?.id ?? '')});
    saveDish.reset();
    setEditing('new');
  };
  const startEdit = (dish: MenuDish) => {
    form.reset({
      categoryId: String(dish.categoryId),
      name: dish.name,
      description: dish.description,
      price: toPounds(dish.priceCents),
      vegetarian: dish.vegetarian,
      vegan: dish.vegan,
      glutenFree: dish.glutenFree,
      available: dish.available,
    });
    saveDish.reset();
    setEditing(dish.id);
  };

  const check = (name: 'vegetarian' | 'vegan' | 'glutenFree' | 'available', label: string) => (
    <label className="check-row" htmlFor={`f-${name}`}>
      <input id={`f-${name}`} type="checkbox" checked={Boolean(form.values[name])} onChange={e => form.set(name, e.target.checked)} />
      {label}
    </label>
  );

  return (
    <div className="app-page">
      <div className="app-page-head">
        <div>
          <h2>Delivery menu</h2>
          <p className="muted">
            What customers can order on <a href="/order/">the order page</a>. Changes show there within a minute. Mark a dish sold out
            when it runs out; it stays on the menu, greyed out.
          </p>
        </div>
        {editing === null && categories.length > 0 && <Button onClick={() => startNew()}>Add a dish</Button>}
      </div>

      {editing !== null && (
        <form className="app-card form-card" onSubmit={form.submit(values => saveDish.mutate(values))} noValidate>
          <h3>{editing === 'new' ? 'New dish' : 'Edit dish'}</h3>
          <div className="form-grid">
            <Field id="f-name" label="Dish" error={form.error('name')}>
              <input {...form.field('name')} placeholder="Half free-range chicken" autoComplete="off" />
            </Field>
            <Field id="f-price" label="Price (£)" hint="Pounds and pence, like 12.50." error={form.error('price')}>
              <input {...form.field('price')} inputMode="decimal" placeholder="12.50" />
            </Field>
            <Field id="f-categoryId" label="Section" error={form.error('categoryId')}>
              <select {...form.field('categoryId')}>
                {categories.map(category => (
                  <option key={category.id} value={String(category.id)}>
                    {category.name}
                  </option>
                ))}
              </select>
            </Field>
            <div className="full">
              <Field id="f-description" label="Description" optional hint="One line: what's with it." error={form.error('description')}>
                <input {...form.field('description')} placeholder="Harissa, charred hispi cabbage, garlic yoghurt" />
              </Field>
            </div>
            <fieldset className="full check-group">
              <legend>Dietary</legend>
              {check('vegetarian', 'Vegetarian')}
              {check('vegan', 'Vegan')}
              {check('glutenFree', 'Gluten-free')}
            </fieldset>
            <div className="full">{check('available', 'Available to order now (untick for sold out)')}</div>
          </div>
          {saveDish.error && <ErrorNote error={saveDish.error} />}
          <div className="actions">
            <Button type="submit" pending={saveDish.isPending} pendingLabel="Saving…">
              {editing === 'new' ? 'Add to the menu' : 'Save changes'}
            </Button>
            <Button variant="ghost" onClick={close} disabled={saveDish.isPending}>
              Cancel
            </Button>
          </div>
        </form>
      )}

      {data.error ? (
        <ErrorNote error={data.error} />
      ) : data.isPending ? (
        <p className="muted">Loading…</p>
      ) : categories.length === 0 ? (
        <section className="app-card">
          <div className="app-empty">
            <h3>No delivery menu yet</h3>
            <p className="muted">
              Start from the dishes already on your website’s menu page, then change prices and remove what doesn’t travel well. Or add
              your own sections below.
            </p>
            <Button onClick={() => importMenu.mutate()} pending={importMenu.isPending} pendingLabel="Copying the menu…">
              Copy in the website menu
            </Button>
            {importMenu.error && <ErrorNote error={importMenu.error} />}
          </div>
        </section>
      ) : (
        categories.map(category => (
          <CategoryCard
            key={category.id}
            category={category}
            busyId={busyId}
            formOpen={editing !== null}
            onAdd={() => startNew(category.id)}
            onEdit={startEdit}
            onToggle={dish => toggle.mutate(dish)}
            togglePending={id => toggle.isPending && toggle.variables?.id === id}
            onDelete={id => removeDish.mutate(id)}
            deletePending={id => removeDish.isPending && removeDish.variables === id}
          />
        ))
      )}
      {(toggle.error || removeDish.error) && <ErrorNote error={(toggle.error ?? removeDish.error)!} />}

      {!data.isPending && !data.error && <Sections categories={categories} refresh={refresh} />}
    </div>
  );
}

function CategoryCard({
  category,
  busyId,
  formOpen,
  onAdd,
  onEdit,
  onToggle,
  togglePending,
  onDelete,
  deletePending,
}: {
  category: MenuCategoryRow;
  busyId: number | null;
  formOpen: boolean;
  onAdd: () => void;
  onEdit: (dish: MenuDish) => void;
  onToggle: (dish: MenuDish) => void;
  togglePending: (id: number) => boolean;
  onDelete: (id: number) => void;
  deletePending: (id: number) => boolean;
}) {
  const soldOut = category.dishes.filter(dish => !dish.available).length;
  return (
    <section className="app-card" aria-labelledby={`section-${category.id}`}>
      <div className="app-card-head">
        <h3 id={`section-${category.id}`}>
          {category.name}{' '}
          <span className="muted small">
            {category.dishes.length} {category.dishes.length === 1 ? 'dish' : 'dishes'}
            {soldOut ? `, ${soldOut} sold out` : ''}
          </span>
        </h3>
        {!formOpen && (
          <Button variant="ghost" size="sm" onClick={onAdd}>
            Add a dish here
          </Button>
        )}
      </div>
      {category.dishes.length === 0 ? (
        <p className="muted">No dishes in this section yet. It stays hidden on the order page until it has one.</p>
      ) : (
        <div className="table-scroll">
          <table className="app-table">
            <thead>
              <tr>
                <th>Dish</th>
                <th>Price</th>
                <th>Status</th>
                <th>
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {category.dishes.map(dish => {
                const busy = busyId === dish.id;
                return (
                  <tr key={dish.id} aria-busy={busy || undefined}>
                    <td>
                      <strong>{dish.name}</strong>
                      {dish.description && <div className="muted small">{dish.description}</div>}
                    </td>
                    <td>{formatPrice(dish.priceCents)}</td>
                    <td>
                      <span className={`status-chip ${dish.available ? 'status-confirmed' : 'status-cancelled'}`}>
                        {dish.available ? 'Available' : 'Sold out'}
                      </span>
                    </td>
                    <td>
                      <div className="row-actions">
                        <Button
                          variant="ghost"
                          size="sm"
                          pending={togglePending(dish.id)}
                          pendingLabel="Saving…"
                          disabled={busy}
                          onClick={() => onToggle(dish)}>
                          {dish.available ? 'Mark sold out' : 'Back on'}
                        </Button>
                        <Button variant="link" size="sm" disabled={busy || formOpen} onClick={() => onEdit(dish)}>
                          Edit
                        </Button>
                        <ConfirmButton
                          question={`Delete “${dish.name}”?`}
                          confirmLabel="Yes, delete"
                          pendingLabel="Deleting…"
                          pending={deletePending(dish.id)}
                          disabled={busy}
                          onConfirm={() => onDelete(dish.id)}>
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
    </section>
  );
}

/** Add, rename and delete the menu's sections. */
function Sections({categories, refresh}: {categories: MenuCategoryRow[]; refresh: () => Promise<unknown>}) {
  const [renaming, setRenaming] = useState<number | 'new' | null>(null);
  const form = useForm({sectionName: ''}, SECTION_RULES);
  const save = useMutation({
    mutationFn: ({sectionName: name}: {sectionName: string}) =>
      renaming === 'new'
        ? read(api.delivery.manage.categories.$post({json: {name}}))
        : read(api.delivery.manage.categories[':id'].$patch({param: {id: String(renaming)}, json: {name}})),
    onSuccess: () => {
      setRenaming(null);
      form.reset();
      return refresh();
    },
    onError: (error: Error) => {
      if (error instanceof ApiError && error.fields.name) form.setServerErrors({sectionName: error.fields.name});
    },
  });
  const remove = useMutation({
    mutationFn: (id: number) => read(api.delivery.manage.categories[':id'].$delete({param: {id: String(id)}})),
    onSettled: refresh,
  });

  return (
    <section className="app-card" aria-labelledby="sections-title">
      <div className="app-card-head">
        <h3 id="sections-title">Sections</h3>
        {renaming === null && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              form.reset({sectionName: ''});
              save.reset();
              setRenaming('new');
            }}>
            Add a section
          </Button>
        )}
      </div>
      {renaming !== null && (
        <form className="inline-form" onSubmit={form.submit(values => save.mutate(values))} noValidate>
          <Field id="f-sectionName" label={renaming === 'new' ? 'New section' : 'Section name'} error={form.error('sectionName')}>
            <input {...form.field('sectionName')} placeholder="Mains" autoComplete="off" />
          </Field>
          <div className="actions">
            <Button type="submit" pending={save.isPending} pendingLabel="Saving…">
              {renaming === 'new' ? 'Add section' : 'Save'}
            </Button>
            <Button variant="ghost" disabled={save.isPending} onClick={() => setRenaming(null)}>
              Cancel
            </Button>
          </div>
          {save.error && !(save.error instanceof ApiError && save.error.fields.name) && <ErrorNote error={save.error} />}
        </form>
      )}
      {categories.length > 0 && (
        <ul className="section-list">
          {categories.map(category => (
            <li key={category.id}>
              <span>
                {category.name} <span className="muted small">({category.dishes.length})</span>
              </span>
              <span className="row-actions">
                <Button
                  variant="link"
                  size="sm"
                  disabled={renaming !== null || remove.isPending}
                  onClick={() => {
                    form.reset({sectionName: category.name});
                    save.reset();
                    setRenaming(category.id);
                  }}>
                  Rename
                </Button>
                <ConfirmButton
                  question={`Delete the section “${category.name}”?`}
                  confirmLabel="Yes, delete"
                  pendingLabel="Deleting…"
                  pending={remove.isPending && remove.variables === category.id}
                  disabled={remove.isPending || category.dishes.length > 0}
                  onConfirm={() => remove.mutate(category.id)}>
                  Delete
                </ConfirmButton>
              </span>
            </li>
          ))}
        </ul>
      )}
      <p className="muted small">A section can be deleted once it has no dishes. New sections and dishes go to the end of the menu.</p>
      {remove.error && <ErrorNote error={remove.error} />}
    </section>
  );
}
