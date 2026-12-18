import { useField } from '../fields.ts';
import { t, tText } from '../i18n.ts';
import { rooms } from './view.ts';
import type { HeatmapView } from './model.ts';

// Campus, building, minimum seats and classroom types: the room scope of Room occupancy and the
// classroom finder (roomsInScope in occupancy.ts).
export default function ScopeFilters({ view, scope, onClear }: { view: unknown; scope: HeatmapView['scope']; onClear: () => void }) {
  const campus = useField(view, scope.campus, (el) => rooms.setScope('campus', el.value));
  const building = useField(view, scope.building, (el) => rooms.setScope('building', el.value));
  const seats = useField(view, scope.minSeats, (el) => rooms.setScope('minSeats', el.value));
  const toggleType = (type: string) =>
    rooms.setScope(
      'types',
      scope.types.filter((x) => (x.value === type ? !x.checked : x.checked)).map((x) => x.value),
    );
  return (
    <section className="panel scope-panel">
      <div className="panel-content">
        <div className="filter-bar">
          <label>
            {t('occupancy.campus')}
            <select id="room-campus" ref={campus}>
              <option value="">{t('occupancy.allCampuses')}</option>
              {scope.campuses.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </label>
          <label>
            {t('occupancy.building')}
            <select id="room-building" ref={building}>
              <option value="">{t('occupancy.allBuildings')}</option>
              {scope.buildings.map((b) => (
                <option key={b}>{b}</option>
              ))}
            </select>
          </label>
          <label>
            {t('occupancy.minimumSeats')}
            <input id="room-min-seats" type="number" min="0" step="1" placeholder={t('occupancy.anyCapacity')} ref={seats} />
          </label>
          <button id="reset-room-filters" type="button" onClick={onClear}>
            {t('common.clearFilters')}
          </button>
        </div>
        <fieldset className="type-filters">
          <legend>
            {t('occupancy.classroomTypes')} <span>{t('occupancy.chooseAnyCombinationNoneSelected')}</span>
          </legend>
          {scope.types.map((type) => (
            <label className="type-chip" key={type.value}>
              <input type="checkbox" data-room-type={type.value} checked={type.checked} onChange={() => toggleType(type.value)} />
              <span>{tText(type.label)}</span>
            </label>
          ))}
        </fieldset>
      </div>
    </section>
  );
}
