import { useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { t } from './i18n.ts';
import type { RecordField } from './core/record-models.ts';

type OnSelect = (key: string, element: HTMLSelectElement) => void;
interface Props {
  fields: RecordField[];
  custom?: Record<string, (field: RecordField) => ReactNode>;
  onSelect?: OnSelect;
}

// The fields of a record form (recordFieldsModel in records.ts). The fields are uncontrolled: the
// form is read by name when it is saved (readForm in app.ts). Building and Department offer the
// choices of the chosen campus and faculty. `custom` draws some fields itself (by key), and
// `onSelect(key, element)` hears every list's change.
export default function RecordFields({ fields, custom = {}, onSelect }: Props) {
  const [parents, setParents] = useState<Record<string, string | string[]>>(() => Object.fromEntries(fields.filter((f) => fields.some((g) => g.dependsOn === f.key)).map((f) => [f.key, f.value])));
  return fields.map((field) =>
    custom[field.key] ? (
      <Custom key={field.key} render={custom[field.key]} field={field} />
    ) : (
      <Field field={field} key={field.key} parents={parents} onSelect={onSelect} setParent={(value: string) => setParents((p) => ({ ...p, [field.key]: value }))} />
    ),
  );
}

const Custom = ({ render, field }: { render: (field: RecordField) => ReactNode; field: RecordField }) => render(field);

interface FieldProps {
  field: RecordField;
  parents: Record<string, string | string[]>;
  setParent: (value: string) => void;
  onSelect?: OnSelect;
}

function Field({ field, parents, setParent, onSelect }: FieldProps) {
  const label = t(field.label);
  if (field.type === 'textarea')
    return (
      <label>
        {label}
        <textarea name={field.key} rows={4} required={field.required} defaultValue={field.value} />
      </label>
    );
  if (field.type !== 'select')
    return (
      <label>
        {label}
        <input name={field.key} type={field.type} defaultValue={field.value} min={field.min} max={field.max} step={field.step} required={field.required} />
      </label>
    );
  const isParent = field.key in parents;
  const choices = field.dependsOn ? (field.choicesBy?.[String(parents[field.dependsOn])] || []).map((v) => ({ value: v, label: v })) : field.options || [];
  const help = field.key + '-selection-help';
  return (
    <label>
      {label}
      <select
        // A dependent list starts again when its campus or faculty changes.
        key={field.dependsOn ? String(parents[field.dependsOn]) : undefined}
        name={field.key}
        required={field.required}
        multiple={field.multiple}
        size={field.multiple ? 5 : undefined}
        aria-describedby={field.multiple ? help : undefined}
        defaultValue={field.value}
        onChange={(e) => {
          // Drawn at once, so the dependent list is ready for whoever reads the form next.
          if (isParent) flushSync(() => setParent(e.target.value));
          onSelect?.(field.key, e.target);
        }}
      >
        {field.empty != null && !field.dependsOn && <option value="">{t(field.empty)}</option>}
        {choices.map((o) => (
          <option value={o.value} key={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      {field.multiple && <small id={help}>{t('Optional. Use Ctrl or Command to select or clear individual names.')}</small>}
    </label>
  );
}
