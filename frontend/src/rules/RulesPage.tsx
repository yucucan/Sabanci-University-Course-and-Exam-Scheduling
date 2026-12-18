import { useField } from '../fields.ts';
import { t } from '../i18n.ts';
import RecordTable from '../RecordTable.tsx';
import { PageHeading } from '../ui.tsx';
import ViewControls from '../ViewControls.tsx';
import { useMemo } from 'react';
import { sharedViewer, useModel, useTables } from '../hooks.ts';
import { rules, type ConstraintKey } from './model.ts';
import { useViewState, viewState } from '../viewState.ts';
import { blockPolicyModel, constraintGroupModel, relationshipTableModel } from '../core/planning.ts';

// The constraint cards' order (constraintGroupModel in planning.ts), kept for the whole visit.
const SORTS = [
  ['default', 'Priority and name'],
  ['name', 'Constraint name: A–Z'],
  ['name-desc', 'Constraint name: Z–A'],
  ['importance-desc', 'Importance: highest first'],
  ['importance', 'Importance: lowest first'],
].map(([value, label]) => ({ value, label }));
const ruleOrder = viewState([], () => ({ sort: 'default' }));

type Group = ReturnType<typeof constraintGroupModel>;
type Page = ReturnType<typeof blockPolicyModel> & { readOnly: boolean; hard: Group; soft: Group; sort: string; sorts: { value: string; label: string }[] };
type Relationships = ReturnType<typeof relationshipTableModel> & { key: 'standardRules' | 'orderRules'; query: string; sort: string };

// The Rules page (#rules): hard and soft constraints as cards, academic block and staff policies,
// and the course relationship tables. Models: constraintGroupModel, blockPolicyModel and
// relationshipTableModel (planning.ts). Add, Edit and Delete use the workspace's record dialogs
// (the [data-action] handler in app.ts).
export default function RulesPage() {
  const view = useModel(() => ({ ...blockPolicyModel(), readOnly: sharedViewer() }), []);
  const r = rules;
  const { sort } = useViewState(ruleOrder);
  const groups = useModel(() => ({ hard: constraintGroupModel('hardConstraints', sort), soft: constraintGroupModel('softConstraints', sort) }), [sort]);
  const v = useMemo(() => ({ ...view, ...groups, sort, sorts: SORTS }), [view, groups, sort]);
  // Each relationship table's search and column order, kept while the page is open.
  const [tables, setQuery, sortColumn] = useTables();
  const relationships = useModel(
    () =>
      (['standardRules', 'orderRules'] as const).map((key): Relationships => {
        const { query = '', sort = '' } = tables[key] || {};
        return { ...relationshipTableModel(key, query, sort), key, query, sort };
      }),
    [tables],
  );
  return (
    <div>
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
      <ViewControls view={v} active={0} sorts={v.sorts} sort={v.sort} onSort={(value) => ruleOrder.set({ sort: value })} />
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
          {relationships.map((table) => (
            <details className="panel" open key={table.key}>
              <summary>{t(table.key === 'standardRules' ? 'Standard relationships (Academic blocks)' : 'Order relationships (Prerequisite sequence in week)')}</summary>
              <div className="panel-content">
                <RelationshipTable v={v} table={table} setQuery={setQuery} sortColumn={sortColumn} />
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

function ConstraintSection({ v, group, description }: { v: Page; group: Group; description: string }) {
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

function ConstraintCard({ v, group, rule }: { v: Page; group: Group; rule: Group['rules'][number] }) {
  const r = rules;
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

function BlockPolicySelect({ v, block, position }: { v: Page; block: Page['blocks'][number]; position: number }) {
  const field = useField(v, block.policy, (el) => rules.setBlockPolicy(position, el.value));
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

function BlockPolicyPanel({ v }: { v: Page }) {
  const r = rules;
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

interface RelationshipProps {
  v: Page;
  table: Relationships;
  setQuery: (key: string, query: string) => void;
  sortColumn: (key: string, column: string) => void;
}

function RelationshipTable({ v, table, setQuery, sortColumn }: RelationshipProps) {
  const r = rules;
  return (
    <RecordTable
      view={v}
      table={table}
      readOnly={v.readOnly}
      onQuery={(value) => setQuery(table.key, value)}
      onSort={(column) => sortColumn(table.key, column)}
      actions={(row) => (
        <button type="button" data-convert-rule={table.key} data-index={row.index} disabled={v.readOnly} onClick={() => r.toggleStrength(table.key, row.index)}>
          {t(row.enforcement === 'Hard' ? 'Make soft' : 'Make hard')}
        </button>
      )}
    />
  );
}
