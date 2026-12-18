import { useState } from 'react';
import { t } from './i18n.js';

// The fields of a record form (recordFieldsModel in records.js). The fields are uncontrolled: the
// form is read by name when it is saved (readForm in app.js). Building and Department offer the
// choices of the chosen campus and faculty.
export default function RecordFields({ fields }) {
  const [parents, setParents] = useState(() => Object.fromEntries(fields.filter((f) => fields.some((g) => g.dependsOn === f.key)).map((f) => [f.key, f.value])));
  return fields.map((field) => <Field field={field} key={field.key} parents={parents} setParent={(value) => setParents((p) => ({ ...p, [field.key]: value }))} />);
}

function Field({ field, parents, setParent }) {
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
  const choices = field.dependsOn ? (field.choicesBy[parents[field.dependsOn]] || []).map((v) => ({ value: v, label: v })) : field.options;
  const help = field.key + '-selection-help';
  return (
    <label>
      {label}
      <select
        // A dependent list starts again when its campus or faculty changes.
        key={field.dependsOn ? parents[field.dependsOn] : undefined}
        name={field.key}
        required={field.required}
        multiple={field.multiple}
        size={field.multiple ? 5 : undefined}
        aria-describedby={field.multiple ? help : undefined}
        defaultValue={field.value}
        onChange={isParent ? (e) => setParent(e.target.value) : undefined}
      >
        {field.empty !== null && !field.dependsOn && <option value="">{t(field.empty)}</option>}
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
