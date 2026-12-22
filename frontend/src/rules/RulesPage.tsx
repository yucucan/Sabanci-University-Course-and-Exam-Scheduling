import { useField } from '../fields.ts';
import { t, tOption, tRole, type MessageKey } from '../i18n.ts';
import RecordTable from '../RecordTable.tsx';
import { PageHeading } from '../ui.tsx';
import ViewControls from '../ViewControls.tsx';
import { useMemo, useRef } from 'react';
import { sharedViewer, useModel, useTables } from '../hooks.ts';
import { rules, type ConstraintKey } from './model.ts';
import { useViewState, viewState } from '../viewState.ts';
import { blockPolicyModel, clashWeightsModel, constraintGroupModel, relationshipTableModel } from '../core/planning.ts';

// The constraint cards' order (constraintGroupModel in planning.ts), kept for the whole visit.
const SORTS = ([
  ['default', 'rules.priorityAndName'],
  ['name', 'rules.constraintNameAZ'],
  ['name-desc', 'rules.constraintNameZA'],
  ['importance-desc', 'rules.importanceHighestFirst'],
  ['importance', 'rules.importanceLowestFirst'],
] satisfies [string, MessageKey][]).map(([value, label]) => ({ value, label }));
const ruleOrder = viewState([], () => ({ sort: 'default' }));

type Group = ReturnType<typeof constraintGroupModel>;
type Page = ReturnType<typeof blockPolicyModel> & { readOnly: boolean; hard: Group; soft: Group; sort: string; sorts: { value: string; label: MessageKey }[]; clash: ReturnType<typeof clashWeightsModel> };
type Relationships = ReturnType<typeof relationshipTableModel> & { key: 'standardRules' | 'orderRules'; query: string; sort: string };

// The Rules page (#rules): hard and soft constraints as cards, academic block and staff policies,
// and the course relationship tables. Models: constraintGroupModel, blockPolicyModel and
// relationshipTableModel (planning.ts). Add, Edit and Delete use the workspace's record dialogs
// (the [data-action] handler in app.ts).
export default function RulesPage() {
  const view = useModel(() => ({ ...blockPolicyModel(), clash: clashWeightsModel(), readOnly: sharedViewer() }), []);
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
      <PageHeading title='common.schedulingRules' description='rules.recordMandatoryRestrictionsAndWeighted' />
      <div className="notice">
        <strong>{t('rules.manageConstraints')}</strong> {t('rules.chooseHardOrSoftOn')}
      </div>
      <ViewControls view={v} active={0} sorts={v.sorts} sort={v.sort} onSort={(value) => ruleOrder.set({ sort: value })} />
      <ConstraintSection v={v} group={v.hard} description='rules.reviewInstitutionalAndPhysicalRestrictions' />
      <ConstraintSection
        v={v}
        group={v.soft}
        description='rules.useThesePrioritiesDuringFaculty'
      />
      <BlockPolicyPanel v={v} />
      <ClashWeightsPanel v={v} />
      <details className="panel">
        <summary>{t('rules.courseAcademicBlockRelationships')}</summary>
        <div className="panel-content">
          <p className="muted">{t('rules.defineCrossFacultyAcademicConflict')}</p>
          {relationships.map((table) => (
            <details className="panel" open key={table.key}>
              <summary>{table.key === 'standardRules' ? t('rules.standardRelationshipsAcademicBlocks') : t('rules.orderRelationshipsPrerequisiteSequenceIn')}</summary>
              <div className="panel-content">
                <RelationshipTable v={v} table={table} setQuery={setQuery} sortColumn={sortColumn} />
              </div>
            </details>
          ))}
        </div>
      </details>
      <section className="panel">
        <div className="panel-content">
          <h2>{t('common.scheduleChecks')}</h2>
          <p>
            <a className="text-link" href="#issues">
              {t('common.scheduleChecks')}
            </a>{' '}
            {t(
              'rules.evaluatesRoomCapacityAvailabilityResource',
            )}
          </p>
        </div>
      </section>
    </div>
  );
}

function ConstraintSection({ v, group, description }: { v: Page; group: Group; description: MessageKey }) {
  const { key, hard } = group;
  return (
    <section className={'panel constraint-section ' + (hard ? 'hard' : 'soft')} aria-labelledby={key + '-heading'}>
      <div className="section-heading">
        <h2 id={key + '-heading'}>
          {t(group.title)} <span className="count-badge">{group.count}</span>
        </h2>
        <button type="button" className={hard ? 'primary' : undefined} data-action="add" data-key={key} disabled={v.readOnly}>
          + {hard ? t('rules.addHardConstraint') : t('rules.addSoftConstraint')}
        </button>
      </div>
      <div className="panel-content">
        <p className="muted">{t(description)}</p>
        {group.rules.length ? (
          <div className="constraint-grid">
            {group.rules.map((rule) => (
              <ConstraintCard v={v} group={group} rule={rule} key={rule.index} />
            ))}
          </div>
        ) : (
          <p className="empty">{t('rules.noConstraintsInThisGroup')}</p>
        )}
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
          <strong>{t('common.linkedTeachingStaff')}</strong>
          <ul>
            {rule.staff.map((person) => (
              <li key={person.index}>
                <a className="text-link" href={'#instructors/edit/' + person.index}>
                  {person.name}
                </a>{' '}
                · {tRole(person.role)}
              </li>
            ))}
          </ul>
        </div>
      )}
      {!hard && (
        <label className="importance-editor">
          {t('rules.priority')}{' '}
          <input type="number" min="0" max="100" step="1" data-rule-importance={rule.index} aria-label={`${t('rules.importanceOf')} ${rule.name}`} ref={importance} disabled={v.readOnly} />
          <span className="priority-scale">/ 100</span>
        </label>
      )}
      <div className="constraint-card-bottom">
        <label className="constraint-strength">
          {t('rules.constraintType')}
          <select data-constraint-type={key} data-index={rule.index} aria-label={`${t('rules.constraintTypeFor')} ${rule.name}`} ref={type} disabled={v.readOnly}>
            <option value="Hard">{t('common.hard')}</option>
            <option value="Soft">{t('common.soft')}</option>
          </select>
        </label>
        <div className="actions">
          <button type="button" data-action="edit" data-key={key} data-index={rule.index} aria-label={`${t('common.edit')} ${rule.name}`} disabled={v.readOnly}>
            {t('common.edit')}
          </button>
          <button type="button" className="danger" data-action="delete" data-key={key} data-index={rule.index} aria-label={`${t('common.delete')} ${rule.name}`} disabled={v.readOnly}>
            {t('common.delete')}
          </button>
        </div>
      </div>
    </article>
  );
}

function BlockPolicySelect({ v, block, position }: { v: Page; block: Page['blocks'][number]; position: number }) {
  const field = useField(v, block.policy, (el) => rules.setBlockPolicy(position, el.value));
  const weight = useField(v, block.weight, (el) => rules.setBlockWeight(position, el.value));
  const attr = block.kind === 'standardRule' ? { 'data-std-block-policy': block.index } : { 'data-wb-block-policy': block.id };
  return (
    <div className="actions">
      <select {...attr} aria-label={`${t('rules.blockOverlapPolicyFor')} ${block.id}`} ref={field} disabled={v.readOnly}>
        {block.options.map((o) => (
          <option key={o.value} value={o.value}>
            {tOption(o.label)}
          </option>
        ))}
      </select>
      {block.policy === 'Soft (Weighted)' && (
        <input
          type="number"
          min="0"
          max="100"
          step="1"
          data-block-weight={position}
          aria-label={`${t('rules.importanceOf')} ${block.id}`}
          ref={weight}
          disabled={v.readOnly}
        />
      )}
    </div>
  );
}

function BlockPolicyPanel({ v }: { v: Page }) {
  const r = rules;
  return (
    <section className="panel" id="role-block-policy-panel">
      <div className="section-heading">
        <h2>{t('rules.multiSectionAcademicBlocksRole')}</h2>
        <span className="tag">
          {v.blocks.length} {t(v.blocks.length === 1 ? 'rules.block' : 'rules.blocks')}
        </span>
      </div>
      <div className="panel-content">
        <p className="muted">
          {t('rules.configureWhetherEachAcademicConflict')} <strong>{tOption('All-Pairs')}</strong> {t('rules.separation')} <strong>{tOption('Lectures Only')}</strong>
          {t('rules.or')} <strong>{tOption('Multi-Section Choice')}</strong>{' '}
          {t('rules.allowingParallelSectionsToOverlap')}{' '}
          <strong>{t('rules.teamRule')}</strong>
          {t(
            'rules.likeTheSolversDefaultRun',
          )}{' '}
          <strong>{tOption('Coordinator Only')}</strong> {t('rules.or2')} <strong>{tOption('Team-Taught Pool')}</strong> {t('rules.staffModesBelowOrInside')}
        </p>
        {v.blocks.length ? (
          <div className="table-wrap">
            <table id="block-policy-table">
              <thead>
                <tr>
                  <th>{t('rules.academicBlock')}</th>
                  <th>{t('rules.coursesElements')}</th>
                  <th>{t('rules.blockOverlapPolicy')}</th>
                  <th>{t('rules.syntheticCohortCheck')}</th>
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
          <p className="empty">{t('rules.noDifferentTimeAcademicBlocks')}</p>
        )}
        {v.courses.length > 0 && (
          <details className="relax-details">
            <summary>
              {t('rules.roleAwareTeachingStaffPolicy')} ({v.courses.length} {t('rules.courseSWithLabsOr')})
            </summary>
            <div className="table-wrap">
              <table id="staff-policy-batch-table">
                <thead>
                  <tr>
                    <th>{t('rules.course')}</th>
                    <th>{t('rules.lectures')}</th>
                    <th>{t('rules.labsRecitations')}</th>
                    <th>{t('rules.batchStaffConflictPolicy')}</th>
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
                              {t('rules.labsCoordinatorOnly')}
                            </button>
                          )}
                          {c.sections > 1 && (
                            <button type="button" data-batch-staff-policy="lecs-team" data-course-idx={c.index} disabled={v.readOnly} onClick={() => r.setStaffPolicies(c.index, 'lecs-team')}>
                              {t('rules.lecturesTeamTaughtPool')}
                            </button>
                          )}
                          <button type="button" data-batch-staff-policy="reset" data-course-idx={c.index} disabled={v.readOnly} onClick={() => r.setStaffPolicies(c.index, 'reset')}>
                            {t('rules.resetToCheckConflicts')}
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

function ClashWeightInput({ v, row }: { v: Page; row: Page['clash']['rows'][number] }) {
  const field = useField(v, row.weight, (el) => rules.setClashWeight(row.courseA, row.courseB, el.value));
  return (
    <input
      type="number"
      min="0"
      max="100"
      step="1"
      data-clash-weight={`${row.courseA}|${row.courseB}`}
      aria-label={`${t('rules.clashWeightFor')} ${row.courseA} / ${row.courseB}`}
      ref={field}
      disabled={v.readOnly}
    />
  );
}

function ClashWeightsPanel({ v }: { v: Page }) {
  const r = rules;
  const courseARef = useRef<HTMLSelectElement>(null);
  const courseBRef = useRef<HTMLSelectElement>(null);
  const weightRef = useRef<HTMLInputElement>(null);
  const addPair = () => {
    const a = courseARef.current?.value || '';
    const b = courseBRef.current?.value || '';
    const w = weightRef.current?.value || '50';
    r.setClashWeight(a, b, w);
  };
  return (
    <section className="panel" id="clash-weights-panel">
      <div className="section-heading">
        <h2>{t('rules.coursePairClashWeights')}</h2>
        <span className="tag" id="clash-weights-count">
          {v.clash.rows.length} {t('rules.pairs')}
        </span>
      </div>
      <div className="panel-content">
        <p className="muted">{t('rules.coursePairClashWeightsHelp')}</p>
        <div className="toolbar">
          <button type="button" id="prefill-clash-weights" disabled={v.readOnly} onClick={() => r.prefillClashWeights()}>
            {t('rules.prefillHistoricalWeights')}
          </button>
          <select key={'a:' + v.clash.activeCourses.join('|')} id="clash-course-a" ref={courseARef} aria-label={t('rules.courseA')} disabled={v.readOnly} defaultValue={v.clash.activeCourses[0] || ''}>
            {v.clash.activeCourses.map((code) => (
              <option key={code} value={code}>
                {code}
              </option>
            ))}
          </select>
          <select key={'b:' + v.clash.activeCourses.join('|')} id="clash-course-b" ref={courseBRef} aria-label={t('rules.courseB')} disabled={v.readOnly} defaultValue={v.clash.activeCourses[1] || v.clash.activeCourses[0] || ''}>
            {v.clash.activeCourses.map((code) => (
              <option key={code} value={code}>
                {code}
              </option>
            ))}
          </select>
          <input type="number" id="clash-new-weight" min="0" max="100" step="1" defaultValue="50" ref={weightRef} aria-label={t('rules.weight0100')} disabled={v.readOnly} />
          <button type="button" id="add-clash-weight" disabled={v.readOnly || v.clash.activeCourses.length < 2} onClick={addPair}>
            {t('rules.addPairWeight')}
          </button>
        </div>
        {v.clash.rows.length ? (
          <div className="table-wrap">
            <table id="clash-weights-table">
              <thead>
                <tr>
                  <th>{t('rules.courseA')}</th>
                  <th>{t('rules.courseB')}</th>
                  <th>{t('rules.weight0100')}</th>
                  <th>{t('rules.source')}</th>
                  <th>{t('common.actions')}</th>
                </tr>
              </thead>
              <tbody>
                {v.clash.rows.map((row) => (
                  <tr key={`${row.courseA}|${row.courseB}`}>
                    <td>{row.courseA}</td>
                    <td>{row.courseB}</td>
                    <td>
                      <ClashWeightInput v={v} row={row} />
                    </td>
                    <td>
                      {row.source === 'historical' ? t('rules.historical') : t('rules.manual')}
                      {row.historicalCount ? ` (${row.historicalCount})` : ''}
                    </td>
                    <td>
                      <button type="button" className="danger" data-remove-clash={`${row.courseA}|${row.courseB}`} disabled={v.readOnly} onClick={() => r.removeClashWeight(row.courseA, row.courseB)}>
                        {t('common.delete')}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="empty">{t('rules.noClashWeightsConfigured')}</p>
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
          {row.enforcement === 'Hard' ? t('rules.makeSoft') : t('rules.makeHard')}
        </button>
      )}
    />
  );
}
