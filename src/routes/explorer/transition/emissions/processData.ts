import type { ChartDataset } from 'chart.js';
import { draw as drawPattern } from 'patternomaly';

import Entries from '$lib/entries';
import type { ActivatedSolution, SectoralData } from '$lib/types';

import type { ColorBoxItem } from '$components/ColorBox.svelte';
import type { FilterCriteria } from '$lib/entries';
import { addTransparency, nextColor } from '$lib/colors';
import { createColorBoxItem, nextPattern } from '$lib/patterns';
import { generateSolutionSuffix } from '$lib/compareSolutions.svelte';
import {
	aggregateSectoralEntries,
	getSectoralLabel,
	type SectoralSelection
} from '$lib/sectoral.svelte';

export const components = [
	'carbon_emissions_technology',
	'carbon_emissions_carrier',
	'carbon_emissions_annual_limit',
	'carbon_emissions_budget',
	'carbon_emissions_annual',
	'carbon_emissions_cumulative'
] as const;

export type EmissionComponent = (typeof components)[number];

export type Data = Record<EmissionComponent, Entries>;

export interface Selection {
	solutions: (ActivatedSolution | null)[];
	subdivision: boolean;
	cumulation: string;
	aggregation: 'location' | 'technology_carrier';
	normalization: boolean;
	technologies: string[];
	carriers: string[];
	locations: string[];
	years: string[];
	sectoral: SectoralSelection & {
		technologies: string[];
		carriers: string[];
	};
}

export const EMISSION_TYPE_LABELS: Record<string, string> = {
	process: 'Process',
	fuel: 'Fuel',
	storage: 'Storage',
	transport: 'Transport'
};

export function generateBarDatasetsAndPatterns(
	data: Data[],
	selection: Selection,
	isNormalized: boolean,
	divisionVariable: EmissionComponent,
	years: number[],
	technologies: string[],
	carriers: string[],
	locations: string[]
): [ChartDataset<'bar'>[], ColorBoxItem[]] {
	if (!selection.solutions.length || !data.length) {
		return [[], []];
	}

	let filterCriteria: FilterCriteria;
	let groupByColumns: string[];
	if (!selection.subdivision) {
		filterCriteria = {};
		groupByColumns = [];
	} else if (selection.aggregation == 'location') {
		filterCriteria = {
			technology_carrier: technologies.concat(carriers),
			location: selection.locations
		};
		groupByColumns = ['technology_carrier'];
	} else {
		filterCriteria = {
			technology_carrier: selection.technologies.concat(selection.carriers),
			location: locations
		};
		groupByColumns = ['location'];
	}

	const patterns: ColorBoxItem[] = [];
	const datasets = selection.solutions.flatMap((solution, solutionIndex) => {
		if (!solution) {
			return [];
		}

		let entries: Entries;
		if (selection.subdivision) {
			entries = Entries.concatenate([
				data[solutionIndex].carbon_emissions_carrier.mapIndex((d) => ({
					...d,
					technology_carrier: d.carrier,
					location: d.node
				})),
				data[solutionIndex].carbon_emissions_technology.mapIndex((d) => ({
					...d,
					technology_carrier: d.technology
				}))
			]);
		} else if (selection.cumulation == 'Annual') {
			entries = data[solutionIndex].carbon_emissions_annual;
		} else {
			entries = data[solutionIndex].carbon_emissions_cumulative;
		}

		entries = entries
			.filterByCriteria(filterCriteria)
			.groupBy(groupByColumns)
			.filterDataByIndex(selection.years.map((year) => years.indexOf(Number(year))));

		if (isNormalized) {
			entries = entries.normalize();
		}

		const suffix = generateSolutionSuffix(solution);
		const pattern = solutionIndex > 0 ? nextPattern() : undefined;
		patterns.push(createColorBoxItem(suffix, pattern));

		return entries.toArray().map((entry) => {
			const label =
				entries.length === 1
					? divisionVariable
					: selection.aggregation === 'location'
						? entry.index.technology_carrier
						: entry.index.location;
			const color = nextColor(label);
			return {
				label,
				data: entry.data,
				borderColor: color,
				backgroundColor:
					pattern !== undefined
						? drawPattern(pattern, addTransparency(color))
						: addTransparency(color),
				stack: suffix
			} as ChartDataset<'bar'>;
		});
	});

	return [datasets, patterns];
}

export function generateSectoralBarDatasetsAndPatterns(
	data: SectoralData[],
	selection: Selection,
	isNormalized: boolean,
	years: number[]
): [ChartDataset<'bar'>[], ColorBoxItem[]] {
	const sources = new Set([...selection.sectoral.technologies, ...selection.sectoral.carriers]);

	const patterns: ColorBoxItem[] = [];
	const datasets = selection.solutions.flatMap((solution, solutionIndex) => {
		if (!solution || !data[solutionIndex]) {
			return [];
		}

		let entries = aggregateSectoralEntries(
			data[solutionIndex].entries,
			selection.sectoral,
			selection.years,
			years,
			(index) => sources.has(index.source)
		);

		if (isNormalized) {
			entries = entries.normalize();
		}

		const suffix = generateSolutionSuffix(solution);
		const pattern = solutionIndex > 0 ? nextPattern() : undefined;
		patterns.push(createColorBoxItem(suffix, pattern));

		return entries.toArray().map((entry) => {
			const group = selection.sectoral.group;
			const label = getSectoralLabel(group, entry.index[group], EMISSION_TYPE_LABELS);
			const color = nextColor(label);
			return {
				label,
				data: entry.data,
				borderColor: color,
				backgroundColor:
					pattern !== undefined
						? drawPattern(pattern, addTransparency(color))
						: addTransparency(color),
				stack: suffix
			} as ChartDataset<'bar'>;
		});
	});

	return [datasets, patterns];
}

/**
 * Generates the line datasets of the emission limit or budget.
 * @param showsTotal Whether the bars show the total emissions, i.e., all filter options are selected.
 * The line is hidden otherwise, because it can only be compared to the total emissions.
 */
export function generateLineDatasets(
	data: Data[],
	selection: Selection,
	isNormalized: boolean,
	showsTotal: boolean
): ChartDataset<'line'>[] {
	if (selection.solutions.length === 0 || isNormalized || !showsTotal) {
		return [];
	}

	return selection.solutions.flatMap((solution, solutionIndex) => {
		if (!solution) {
			return [];
		}

		const isAnnual =
			selection.sectoral.enabled || selection.subdivision || selection.cumulation == 'Annual';

		let entry: number[];
		if (isAnnual) {
			if (data[solutionIndex].carbon_emissions_annual_limit.length === 0) {
				return [];
			}
			entry = data[solutionIndex].carbon_emissions_annual_limit.entries[0].data;
		} else {
			if (data[solutionIndex].carbon_emissions_budget.length === 0) {
				return [];
			}
			const value = Number(data[solutionIndex].carbon_emissions_budget.entries[0].data[0]);
			entry = selection.years.map(() => value);
		}

		const suffix = generateSolutionSuffix(solution);
		const label =
			(isAnnual ? 'Annual Emissions Limit' : 'Carbon Emissions Budget') +
			(selection.solutions.length > 1 ? ` (${suffix})` : '');
		const color = nextColor(label);

		return [
			{
				label,
				data: entry,
				borderColor: color,
				backgroundColor: addTransparency(color),
				type: 'line' as const
			}
		];
	});
}
