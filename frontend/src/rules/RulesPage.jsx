import { useField } from '../fields.js';
import { t } from '../i18n.js';
import { PageHeading } from '../ui.jsx';
import ViewControls from '../ViewControls.jsx';
import { rules, useRules } from './store.js';

// The Rules page (#rules): hard and soft constraints as cards, academic block and staff policies,
// and the course relationship tables. Models: constraintGroupModel, blockPolicyModel and
// relationshipTableModel (planning.js). Add, Edit and Delete use the workspace's record dialogs
// (the [data-action] handler in app.js).
export default function RulesPage() {
  const [v, ref] = useRules((r) => r.view());
  const r = rules();
  return (
    <div ref={ref}>
      <PageHeading title="Scheduling rules" description="Record mandatory restrictions and weighted preferences." />
      <div className="constraint-intro">
        <div>
          <span className="eyebrow">{t('UNIVERSITY-WIDE SCHEDULING')}</span>
          <h2>{t('Requirements and preferences')}</h2>
          <p>{t('Hard restrictions describe requirements for a schedule. Soft restrictions record preferences for faculty review.')}</p>
        </div>
        <div className="constraint-totals">
          <button type="button" data-constraint-jump="hardConstraints-heading" onClick={() => r.jump('hardConstraints-heading')}>
            <strong>{v.hard.count}</strong>
            <span>{t('Hard constraints')}</span>
          </button>
          <button type="button" data-constraint-jump="softConstraints-heading" onClick={() => r.jump('softConstraints-heading')}>
            <strong>{v.soft.count}</strong>
            <span>{t('Soft objectives')}</span>
          </button>
        </div>
      </div>
      <div className="notice">
        <strong>{t('Manage constraints.')}</strong> {t('Choose Hard or Soft on each constraint. By default, soft constraints are listed from highest to lowest priority.')}
      </div>
      <ViewControls view={v} active={0} sorts={v.sorts} sort={v.sort} onSort={(value) => r.setSort(value)} />
      <ConstraintSection v={v} group={v.hard} description="Review institutional and physical restrictions before publishing the timetable." />
      <ConstraintSection
        v={v}
        group={v.soft}
        description="Use these priorities during faculty review. Schedule review ranks rooms using its seat fit and building preference settings."
      />
      <BlockPolicyPanel v={v} />
      <details className="panel">
        <summary>{t('Course & academic block relationships')}</summary>
        <div className="panel-content">
          <p className="muted">{t('Define cross-faculty academic conflict blocks (Same/Different Time or Day) and lecture-before-lab ordering constraints.')}</p>
          {v.relationships.map((table) => (
            <details className="panel" open key={table.key}>
              <summary>{t(table.key === 'standardRules' ? 'Standard relationships (Academic blocks)' : 'Order relationships (Prerequisite sequence in week)')}</summary>
              <div className="panel-content">
                <RelationshipTable v={v} table={table} />
              </div>
            </details>
          ))}
        </div>
      </details>
      <section className="panel">
        <div className="panel-content">
          <h2>{t('Schedule checks')}</h2>
          <p>
            <a className="text-link" href="#issues">
              {t('Schedule checks')}
            </a>{' '}
            {t(
              'evaluates room capacity, availability, resource overlaps, travel, turnaround gaps, cohort overlaps, and structured course relationships. Review other policy requirements with faculty before publishing.',
            )}
          </p>
        </div>
      </section>
    </div>
  );
}

function ConstraintSection({ v, group, description }) {
  const { key, hard } = group;
  return (
    <section className={'panel constraint-section ' + (hard ? 'hard' : 'soft')} aria-labelledby={key + '-heading'}>
      <div className="section-heading">
        <div>
          <span className="constraint-kind">{t(hard ? 'MANDATORY RESTRICTIONS' : 'WEIGHTED PREFERENCES')}</span>
          <h2 id={key + '-heading'}>
            {t(group.title)} <span className="count-badge">{group.count}</span>
          </h2>
        </div>
        <button type="button" className={hard ? 'primary' : undefined} data-action="add" data-key={key} disabled={v.readOnly}>
          + {t(hard ? 'Add hard constraint' : 'Add soft constraint')}
        </button>
      </div>
      <div className="panel-content">
        <p>{t(description)}</p>
        <div className="constraint-grid">
          {group.rules.map((rule) => (
            <ConstraintCard v={v} group={group} rule={rule} key={rule.index} />
          ))}
          {!group.rules.length && <p className="empty">{t('No constraints in this group. Add one above.')}</p>}
        </div>
      </div>
    </section>
  );
}

function ConstraintCard({ v, group, rule }) {
  const r = rules();
  const { key, hard } = group;
  const type = useField(v, hard ? 'Hard' : 'Soft', (el) => r.setType(key, rule.index, el.value));
  const importance = useField(v, rule.importance, (el) => r.setImportance(rule.index, el.value));
  return (
    <article className="constraint-card" data-constraint-index={rule.index} data-constraint-key={key}>
      <h3>{rule.name}</h3>
      <small className="constraint-scope">{rule.scope}</small>
      <p>{rule.requirement}</p>
      {rule.staff.length > 0 && (
        <div className="constraint-staff">
          <strong>{t('Linked teaching staff')}</strong>
          <ul>
            {rule.staff.map((person) => (
              <li key={person.index}>
                <a className="text-link" href={'#instructors/edit/' + person.index}>
                  {person.name}
                </a>{' '}
                · {t(person.role)}
              </li>
            ))}
          </ul>
        </div>
      )}
      {!hard && (
        <label className="importance-editor">
          {t('Priority')}{' '}
          <input type="number" min="0" max="100" step="1" data-rule-importance={rule.index} aria-label={`${t('Importance of')} ${rule.name}`} ref={importance} disabled={v.readOnly} />
          <span className="priority-scale">/ 100</span>
        </label>
      )}
      <div className="constraint-card-bottom">
        <label className="constraint-strength">
          {t('Constraint type')}
          <select data-constraint-type={key} data-index={rule.index} aria-label={`${t('Constraint type for')} ${rule.name}`} ref={type} disabled={v.readOnly}>
            <option value="Hard">{t('Hard')}</option>
            <option value="Soft">{t('Soft')}</option>
          </select>
        </label>
        <div className="actions">
          <button type="button" data-action="edit" data-key={key} data-index={rule.index} aria-label={`${t('Edit')} ${rule.name}`} disabled={v.readOnly}>
            {t('Edit')}
          </button>
          <button type="button" className="danger" data-action="delete" data-key={key} data-index={rule.index} aria-label={`${t('Delete')} ${rule.name}`} disabled={v.readOnly}>
            {t('Delete')}
          </button>
        </div>
      </div>
    </article>
  );
}

function BlockPolicySelect({ v, block, position }) {
  const field = useField(v, block.policy, (el) => rules().setBlockPolicy(position, el.value));
  const attr = block.kind === 'standardRule' ? { 'data-std-block-policy': block.index } : { 'data-wb-block-policy': block.id };
  return (
    <select {...attr} aria-label={`${t('Block overlap policy for')} ${block.id}`} ref={field} disabled={v.readOnly}>
      {block.options.map((o) => (
        <option key={o.value} value={o.value}>
          {t(o.label)}
        </option>
      ))}
    </select>
  );
}

function BlockPolicyPanel({ v }) {
  const r = rules();
  return (
    <section className="panel" id="role-block-policy-panel">
      <div className="section-heading">
        <div>
          <span className="eyebrow">{t('POLICY & COHORT STUDIO')}</span>
          <h2>{t('Multi-section academic blocks & role-aware staff policies')}</h2>
        </div>
        <span className="tag">
          {v.blocks.length} {t('block(s)')}
        </span>
      </div>
      <div className="panel-content">
        <p className="muted">
          {t('Configure whether each academic conflict block enforces strict')} <strong>All-Pairs</strong> {t('separation,')} <strong>Lectures Only</strong>
          {t(', or')} <strong>Multi-Section Choice</strong>{' '}
          {t('(allowing parallel sections to overlap when a synthetic student cohort can still form a complete conflict-free timetable). Workbook blocks without a choice follow the')}{' '}
          <strong>{t('Team rule')}</strong>
          {t(
            ', like the solver’s default run: sections every block student must attend stay apart, and each multi-section course keeps one lecture section clear of each single-section course. Configure per-course',
          )}{' '}
          <strong>Coordinator Only</strong> {t('or')} <strong>Team-Taught Pool</strong> {t('staff modes below or inside any section editor.')}
        </p>
        {v.blocks.length ? (
          <div className="table-wrap">
            <table id="block-policy-table">
              <thead>
                <tr>
                  <th>{t('Academic block')}</th>
                  <th>{t('Courses / elements')}</th>
                  <th>{t('Block overlap policy')}</th>
                  <th>{t('Synthetic cohort check')}</th>
                </tr>
              </thead>
              <tbody>
                {v.blocks.map((b, position) => (
                  <tr key={b.kind + b.id + (b.index ?? '')}>
                    <td>
                      <strong>{b.id}</strong>
                    </td>
                    <td>{b.courses}</td>
                    <td>
                      <BlockPolicySelect v={v} block={b} position={position} />
                    </td>
                    <td>
                      <span className="tag">{b.status}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="empty">{t('No Different Time academic blocks configured yet.')}</p>
        )}
        {v.courses.length > 0 && (
          <details className="relax-details">
            <summary>
              {t('Role-aware teaching staff policy batch controls')} ({v.courses.length} {t('course(s) with labs or multiple sections')})
            </summary>
            <div className="table-wrap">
              <table id="staff-policy-batch-table">
                <thead>
                  <tr>
                    <th>{t('Course')}</th>
                    <th>{t('Lectures')}</th>
                    <th>{t('Labs / recitations')}</th>
                    <th>{t('Batch staff conflict policy')}</th>
                  </tr>
                </thead>
                <tbody>
                  {v.courses.map((c) => (
                    <tr key={c.index}>
                      <td>
                        <a className="text-link" href={'#courses/edit/' + c.index}>
                          {c.code}
                        </a>
                      </td>
                      <td>
                        {c.sections} ({c.sectionPolicies})
                      </td>
                      <td>
                        {c.labs} ({c.labPolicies})
                      </td>
                      <td>
                        <div className="actions">
                          {c.labs > 0 && (
                            <button type="button" data-batch-staff-policy="labs-coordinator" data-course-idx={c.index} disabled={v.readOnly} onClick={() => r.setStaffPolicies(c.index, 'labs-coordinator')}>
                              {t('Labs → Coordinator Only')}
                            </button>
                          )}
                          {c.sections > 1 && (
                            <button type="button" data-batch-staff-policy="lecs-team" data-course-idx={c.index} disabled={v.readOnly} onClick={() => r.setStaffPolicies(c.index, 'lecs-team')}>
                              {t('Lectures → Team-Taught Pool')}
                            </button>
                          )}
                          <button type="button" data-batch-staff-policy="reset" data-course-idx={c.index} disabled={v.readOnly} onClick={() => r.setStaffPolicies(c.index, 'reset')}>
                            {t('Reset to Check Conflicts')}
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        )}
      </div>
    </section>
  );
}

function RelationshipTable({ v, table }) {
  const r = rules();
  const search = useField(v, table.query, (el) => r.tableQuery(table.key, el.value), 'input');
  const order = (key) => (table.sort === key ? 'ascending' : table.sort === key + '-desc' ? 'descending' : 'none');
  return (
    <div className="data-table" data-key={table.key}>
      <div className="toolbar">
        <input className="search" type="search" aria-label={`${t('Search')} ${t(table.title)}`} placeholder={`${t('Search')} ${t(table.title).toLowerCase()}…`} ref={search} />
        <button type="button" className="primary" data-action="add" data-key={table.key} disabled={v.readOnly}>
          + {t('Add')} {t(table.title)}
        </button>
      </div>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              {table.columns.map((col) => (
                <th scope="col" aria-sort={order(col.key)} key={col.key}>
                  <button type="button" className="sort-button" data-sort={col.key} onClick={() => r.sortTable(table.key, col.key)}>
                    {t(col.label)} <span aria-hidden="true">{{ ascending: '↑', descending: '↓' }[order(col.key)] || '↕'}</span>
                  </button>
                </th>
              ))}
              <th>{t('Actions')}</th>
            </tr>
          </thead>
          <tbody>
            {table.rows.map((row) => (
              <tr data-row-index={row.index} key={row.index}>
                {row.cells.map((cell, i) => (
                  <td key={table.columns[i].key}>{cell}</td>
                ))}
                <td>
                  <div className="actions">
                    <button type="button" data-convert-rule={table.key} data-index={row.index} disabled={v.readOnly} onClick={() => r.toggleStrength(table.key, row.index)}>
                      {t(row.enforcement === 'Hard' ? 'Make soft' : 'Make hard')}
                    </button>
                    <button type="button" data-action="edit" data-key={table.key} data-index={row.index} disabled={v.readOnly}>
                      {t('Edit')}
                    </button>
                    <button type="button" className="danger" data-action="delete" data-key={table.key} data-index={row.index} disabled={v.readOnly}>
                      {t('Delete')}
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!table.rows.length && <p className="empty">{t(table.total ? 'No records match this search.' : 'No records yet. Add the first one above.')}</p>}
      </div>
      <small className="row-count">
        {table.rows.length === table.total ? `${table.total} ${t('records')}` : `${table.rows.length} ${t('of')} ${table.total} ${t('records')}`}
      </small>
    </div>
  );
}
