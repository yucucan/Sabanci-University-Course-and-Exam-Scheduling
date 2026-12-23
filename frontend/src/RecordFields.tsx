import { useState } from 'react';
import { flushSync } from 'react-dom';
import { t, tDay, tOption } from './i18n.ts';
import type { RecordField } from './core/record-models.ts';

/** A session keeps its day in capitals; the form shows it as a word. */
const optionText = (label: string): string => (/^[A-Z]+DAY$/.test(label) ? tDay(label[0] + label.slice(1).toLowerCase()) : tOption(label));

// The fields of a record form (recordFieldsModel in records.ts), the less common ones under "More
// details". The fields are uncontrolled: the form is read by name when it is saved (readForm in
// app.ts). Building and Department offer the choices of the chosen campus and faculty.
export default function RecordFields({ fields }: { fields: RecordField[] }) {
  const [parents, setParents] = useState<Record<string, string | string[]>>(() => Object.fromEntries(fields.filter((f) => fields.some((g) => g.dependsOn === f.key)).map((f) => [f.key, f.value || f.options?.[0]?.value || ''])));
  const draw = (field: RecordField) => (
    <Field field={field} key={field.key} parents={parents} setParent={(value: string) => setParents((p) => ({ ...p, [field.key]: value }))} />
  );
  const more = fields.filter((f) => f.more);
  return (
    <>
      {fields.filter((f) => !f.more).map(draw)}
      {more.length > 0 && (
        // A field that stops the save must be seen, so its section opens.
        <details onInvalidCapture={(e) => { e.currentTarget.open = true; }}>
          <summary>{t('records.moreDetails')}</summary>
          <div className="form-grid">{more.map(draw)}</div>
        </details>
      )}
    </>
  );
}

interface FieldProps {
  field: RecordField;
  parents: Record<string, string | string[]>;
  setParent: (value: string) => void;
}

function Field({ field, parents, setParent }: FieldProps) {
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
        }}
      >
        {field.empty != null && !field.dependsOn && <option value="">{t(field.empty)}</option>}
        {choices.map((o) => (
          <option value={o.value} key={o.value}>
            {optionText(o.label)}
          </option>
        ))}
      </select>
      {field.multiple && <small id={help}>{t('common.optionalUseCtrlOrCommand')}</small>}
    </label>
  );
}
