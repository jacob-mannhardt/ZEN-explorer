import type Entries from './entries';
import { fetchSectoral } from './temple';
import type { ActivatedSolution, Index, SectoralData, SectoralKind } from './types';

/* eslint-disable svelte/prefer-svelte-reactivity */

/**
 * Scope of the sectoral costs or emissions:
 * - direct: allocated to the production of the sector itself,
 * - upstream: embodied in the carriers that the sector consumes,
 * - total: sum of direct and upstream.
 */
export type SectoralScope = 'total' | 'direct' | 'upstream';

/** Index field of the sectoral data by which the datasets are subdivided. */
export type SectoralGroup = 'sector' | 'source' | 'type' | 'scope' | 'location';

export interface SectoralSelection {
	enabled: boolean;
	scope: SectoralScope;
	group: SectoralGroup;
	sectors: string[];
	locations: string[];
}

export const SECTORAL_SCOPE_OPTIONS: { label: string; value: SectoralScope }[] = [
	{ label: 'Total', value: 'total' },
	{ label: 'Direct', value: 'direct' },
	{ label: 'Upstream', value: 'upstream' }
];

export const SECTORAL_GROUP_OPTIONS: { label: string; value: SectoralGroup }[] = [
	{ label: 'Sector', value: 'sector' },
	{ label: 'Source', value: 'source' },
	{ label: 'Type', value: 'type' },
	{ label: 'Scope', value: 'scope' },
	{ label: 'Location', value: 'location' }
];

const SCOPE_LABELS: Record<string, string> = {
	direct: 'Direct',
	upstream: 'Upstream'
};

export function getDefaultSectoralSelection(): SectoralSelection {
	return {
		enabled: false,
		scope: 'total',
		group: 'sector',
		sectors: [],
		locations: []
	};
}

/**
 * Loads the sectoral costs or emissions of the selected solutions on demand.
 * The data is only fetched once per set of solutions, since the computation in the backend
 * can take up to a minute for large solutions.
 */
export class SectoralLoader {
	data: SectoralData[] = $state([]);
	loading: boolean = $state(false);
	error: string | null = $state(null);

	readonly #kind: SectoralKind;
	#key: string | null = null;

	constructor(kind: SectoralKind) {
		this.#kind = kind;
	}

	/**
	 * Fetches the sectoral data of the given solutions unless it is already loaded or loading.
	 * @param solutions The solutions for which to fetch the sectoral data.
	 */
	async load(solutions: ActivatedSolution[]): Promise<void> {
		const key = solutions.map((s) => `${s.solution_name}/${s.scenario_name}`).join('~');
		if (key === this.#key) return;

		this.#key = key;
		this.loading = true;
		this.error = null;
		this.data = [];

		try {
			const data = await Promise.all(
				solutions.map((s) => fetchSectoral(s.solution_name, this.#kind, s.scenario_name))
			);
			// Discard the response if the selected solutions changed in the meantime
			if (key !== this.#key) return;
			this.data = data;
		} catch (e) {
			if (key !== this.#key) return;
			this.error = e instanceof Error ? e.message : String(e);
		} finally {
			if (key === this.#key) this.loading = false;
		}
	}

	/** The unit of the sectoral data of the first solution. */
	get unit(): string {
		const unit = this.data[0]?.unit.data[0];
		return unit ? unit[0] || unit.units || '' : '';
	}

	/**
	 * Returns the sorted unique values of an index field over all solutions.
	 * @param field The index field, e.g. "sector" or "location".
	 */
	getIndexValues(field: string): string[] {
		const values: Set<string> = new Set();
		this.data.forEach(({ entries }) => entries.forEach(({ index }) => values.add(index[field])));
		return Array.from(values).sort();
	}
}

/**
 * Filters the sectoral entries by the selection and groups them by the selected group.
 * @param entries The sectoral entries of one solution.
 * @param selection The sectoral selection.
 * @param selectedYears The selected years.
 * @param years All years of the solution.
 * @param filterSource Function that returns whether to include an entry based on its source and type.
 * @returns The aggregated entries, indexed by the selected group.
 */
export function aggregateSectoralEntries(
	entries: Entries,
	selection: SectoralSelection,
	selectedYears: string[],
	years: number[],
	filterSource: (index: Index) => boolean
): Entries {
	return entries
		.filter(({ index }) => filterSource(index))
		.filterByCriteria({
			sector: selection.sectors,
			location: selection.locations,
			scope: selection.scope === 'total' ? ['direct', 'upstream'] : [selection.scope]
		})
		.groupBy([selection.group])
		.filterDataByIndex(selectedYears.map((year) => years.indexOf(Number(year))));
}

/**
 * Returns the label of a dataset of the sectoral data.
 * @param group The index field by which the datasets are subdivided.
 * @param value The value of the index field.
 * @param typeLabels Labels of the types of costs or emissions.
 */
export function getSectoralLabel(
	group: SectoralGroup,
	value: string,
	typeLabels: Record<string, string>
): string {
	switch (group) {
		case 'type':
			return typeLabels[value] ?? value;
		case 'scope':
			return SCOPE_LABELS[value] ?? value;
		default:
			return value;
	}
}
