<script lang="ts">
	import type { ChartDataset, ChartOptions, ChartTypeRegistry, TooltipItem } from 'chart.js';

	import MultiSelect from '$components/forms/MultiSelect.svelte';
	import Radio from '$components/forms/Radio.svelte';
	import Chart from '$components/Chart.svelte';
	import FilterSection from '$components/FilterSection.svelte';
	import ToggleButton from '$components/forms/ToggleButton.svelte';
	import MultiSolutionFilter from '$components/solutions/MultiSolutionFilter.svelte';
	import DiagramPage from '$components/DiagramPage.svelte';
	import ChartButtons from '$components/ChartButtons.svelte';
	import Spinner from '$components/Spinner.svelte';
	import ErrorMessage from '$components/ErrorMessage.svelte';
	import type { ColorBoxItem } from '$components/ColorBox.svelte';

	import { fetchTotal, fetchUnit } from '$lib/temple';
	import type { ActivatedSolution } from '$lib/types';
	import { QUERY_PARAM_KEYS, useURLParams } from '$lib/queryParams.svelte';
	import Entries from '$lib/entries';
	import { resetColorState } from '$lib/colors';
	import { resetPatternState } from '$lib/patterns';
	import {
		generateLabelsForSolutionComparison,
		onClickLegendForSolutionComparison,
		resetLegendStateForSolutionComparison
	} from '$lib/compareSolutions.svelte';
	import {
		SECTORAL_GROUP_OPTIONS,
		SECTORAL_SCOPE_OPTIONS,
		SectoralLoader,
		getDefaultSectoralSelection
	} from '$lib/sectoral.svelte';

	import {
		components,
		generateBarDatasetsAndPatterns,
		generateLineDatasets,
		generateSectoralBarDatasetsAndPatterns,
		type Data,
		type EmissionComponent,
		type Selection
	} from './processData';

	useURLParams();

	let data: Data[] = $state([]);
	const sectoral = new SectoralLoader('emissions');
	let subdivisionUnits: { [carrier: string]: string } = $state({});
	let cumulationUnits: { [carrier: string]: string } = $state({});

	let solutionLoading: boolean = $state(false);
	let fetching: boolean = $state(false);

	let years: number[] = $state([]);
	const aggregationOptions: { label: string; value: string }[] = [
		{ label: 'Location', value: 'location' },
		{ label: 'Technology & Carrier', value: 'technology_carrier' }
	];
	const cumulationOptions: string[] = ['Annual', 'Cumulative'];

	let selection: Selection = $state({
		solutions: [null],
		subdivision: true,
		cumulation: 'Annual',
		aggregation: 'location',
		normalization: false,
		technologies: [],
		carriers: [],
		locations: [],
		years: [],
		sectoral: { ...getDefaultSectoralSelection(), technologies: [], carriers: [] }
	});

	let chart = $state<Chart>();

	let hasSomeUnsetSolutions: boolean = $derived(selection.solutions.some((s) => s === null));
	let isNormalized: boolean = $derived(
		selection.normalization && (selection.subdivision || selection.sectoral.enabled)
	);

	//#region Plot options

	let plotName = $derived.by(() => {
		if (!selection.solutions[0]?.solution_name) {
			return '';
		}
		let solutionNames = selection.solutions[0].solution_name.split('.');
		return [
			solutionNames[solutionNames.length - 1],
			selection.solutions[0].scenario_name,
			selection.sectoral.enabled ? 'sectoral_emissions' : divisionVariable
		].join('_');
	});

	let unit: string = $derived.by(() => {
		if (selection.sectoral.enabled) {
			return sectoral.unit;
		} else if (selection.subdivision) {
			return Object.values(subdivisionUnits)[0] || '';
		} else {
			return Object.values(cumulationUnits)[0] || '';
		}
	});

	function getPlotOptions(): ChartOptions {
		return {
			maintainAspectRatio: false,
			scales: {
				x: {
					stacked: true,
					title: {
						display: true,
						text: 'Year'
					}
				},
				y: {
					stacked: true,
					title: {
						display: true,
						text: `Emissions` + (isNormalized ? '' : ` [${unit}]`)
					},
					max: isNormalized ? 1 : undefined,
					suggestedMin: isNormalized ? -1 : undefined
				}
			},
			interaction: {
				intersect: false,
				mode: 'nearest',
				axis: 'x'
			}
		};
	}

	const plotPluginOptions: ChartOptions['plugins'] = {
		tooltip: {
			callbacks: {
				label: (item: TooltipItem<keyof ChartTypeRegistry>) =>
					`${item.dataset.label}: ${item.formattedValue}` + (isNormalized ? '' : ` ${unit}`),
				title: (items: TooltipItem<keyof ChartTypeRegistry>[]) => {
					if (items.length > 0) {
						return `${items[0].label} - ${items[0].dataset.stack}`;
					}
				}
			}
		}
	};

	//#endregion

	//#region Derived options for filters

	let divisionVariable: EmissionComponent = $derived.by(() => {
		if (selection.subdivision) {
			return 'carbon_emissions_carrier';
		} else if (selection.cumulation == 'Annual') {
			return 'carbon_emissions_annual';
		} else {
			return 'carbon_emissions_cumulative';
		}
	});

	let technologies: string[] = $derived.by(() => {
		if (hasSomeUnsetSolutions) {
			return [];
		}
		// eslint-disable-next-line svelte/prefer-svelte-reactivity
		const setTechnologies: Set<string> = new Set();
		data.forEach((d) => {
			d.carbon_emissions_technology.forEach((d) => setTechnologies.add(d.index.technology));
		});
		return Array.from(setTechnologies).sort();
	});

	let carriers: string[] = $derived.by(() => {
		if (hasSomeUnsetSolutions) {
			return [];
		}
		// eslint-disable-next-line svelte/prefer-svelte-reactivity
		const setCarriers: Set<string> = new Set();
		data.forEach((d) => {
			d.carbon_emissions_carrier.forEach(({ index }) => setCarriers.add(index.carrier));
		});
		return Array.from(setCarriers).sort();
	});

	let locations: string[] = $derived.by(() => {
		if (hasSomeUnsetSolutions) {
			return [];
		}
		// eslint-disable-next-line svelte/prefer-svelte-reactivity
		const setLocations: Set<string> = new Set();
		data.forEach((d) =>
			d.carbon_emissions_technology.forEach(({ index }) => setLocations.add(index.location))
		);
		data.forEach((d) =>
			d.carbon_emissions_carrier.forEach(({ index }) => setLocations.add(index.node))
		);
		return Array.from(setLocations).sort();
	});

	let sectors: string[] = $derived(sectoral.getIndexValues('sector'));
	let sectoralLocations: string[] = $derived(sectoral.getIndexValues('location'));

	// Sources of sectoral emissions are either technologies (e.g. process emissions) or carriers (e.g. fuel emissions)
	let sectoralSources: string[] = $derived(sectoral.getIndexValues('source'));
	let allTechnologies: Set<string> = $derived(
		new Set(
			selection.solutions.flatMap((solution) => solution?.detail.system.set_technologies || [])
		)
	);
	let sectoralTechnologies: string[] = $derived(
		sectoralSources.filter((source) => allTechnologies.has(source))
	);
	let sectoralCarriers: string[] = $derived(
		sectoralSources.filter((source) => !allTechnologies.has(source))
	);

	// Whether the bars show the total emissions, which can be compared to the emission limit
	let showsTotal: boolean = $derived.by(() => {
		if (selection.sectoral.enabled) {
			const s = selection.sectoral;
			return (
				s.scope === 'total' &&
				s.sectors.length === sectors.length &&
				s.locations.length === sectoralLocations.length &&
				s.technologies.length === sectoralTechnologies.length &&
				s.carriers.length === sectoralCarriers.length
			);
		} else if (selection.aggregation === 'location') {
			return selection.locations.length === locations.length;
		} else {
			return (
				selection.carriers.length === carriers.length &&
				selection.technologies.length === technologies.length
			);
		}
	});

	//#endregion

	//#region Fetch and process data

	function onSolutionSelected() {
		fetchData();
	}

	async function fetchData() {
		if (selection.solutions.length === 0 || selection.solutions.some((s) => s == null)) {
			return;
		}

		fetching = true;

		const solutions = selection.solutions as ActivatedSolution[];
		let [unitResponse, ...responses] = await Promise.all([
			fetchUnit(solutions[0].solution_name, 'carbon_emissions_annual'),
			...solutions.map((solution) =>
				fetchTotal(
					solution.solution_name,
					[...components],
					solution.scenario_name,
					'',
					'carbon_emissions_carrier'
				)
			)
		]);

		data = responses.map(
			(response) =>
				Object.fromEntries(
					components.map((component) => [
						component,
						Entries.fromRows(response[component]?.data || [])
					])
				) as Data
		);

		if (responses[0].unit?.data) {
			subdivisionUnits = Object.fromEntries(
				responses[0].unit.data.map((unit) => [unit.carrier, unit[0] || unit.units])
			);
		}

		if (unitResponse.data) {
			cumulationUnits = Object.fromEntries(
				unitResponse.data.map((unit: Record<string, string>) => {
					return [unit.carrier, unit[0] || unit.units];
				})
			);
		}

		fetching = false;
	}

	// Sectoral emissions are only fetched when requested, since their computation is expensive
	$effect(() => {
		if (selection.sectoral.enabled && !hasSomeUnsetSolutions && !solutionLoading) {
			sectoral.load(selection.solutions as ActivatedSolution[]);
		}
	});

	let [datasets, patterns]: [ChartDataset<'bar' | 'line'>[], ColorBoxItem[]] = $derived.by(() => {
		resetColorState();
		resetPatternState();
		const [barDatasets, patterns] = selection.sectoral.enabled
			? generateSectoralBarDatasetsAndPatterns(sectoral.data, selection, isNormalized, years)
			: generateBarDatasetsAndPatterns(
					data,
					selection,
					isNormalized,
					divisionVariable,
					years,
					technologies,
					carriers,
					locations
				);
		const lineDatasets = generateLineDatasets(data, selection, isNormalized, showsTotal);
		const datasets = (barDatasets as ChartDataset<'bar' | 'line'>[]).concat(
			lineDatasets as ChartDataset<'bar' | 'line'>[]
		);
		return [datasets, patterns];
	});

	let hideMainContent: boolean = $derived(
		hasSomeUnsetSolutions ||
			selection.years.length == 0 ||
			(!selection.sectoral.enabled && selection.locations.length == 0)
	);

	//#endregion
</script>

<DiagramPage
	parentTitle="The Transition Pathway"
	pageTitle="Emissions"
	subtitle="Annual or cumulative emissions"
	sidebarOnly={hideMainContent}
>
	{#snippet filters()}
		<FilterSection title="Solution Selection">
			<MultiSolutionFilter
				bind:solutions={selection.solutions}
				bind:years
				bind:loading={solutionLoading}
				disabled={fetching || solutionLoading}
				onSelected={onSolutionSelected}
			/>
		</FilterSection>
		{#if !solutionLoading && !hasSomeUnsetSolutions}
			<FilterSection title="Variable Selection">
				<ToggleButton
					bind:value={selection.sectoral.enabled}
					label="Sectoral Allocation"
					disabled={fetching || solutionLoading}
					urlParam={QUERY_PARAM_KEYS.sectoral}
				>
					{#snippet helpText()}
						Allocate the annual emissions to the final demand of the sectors, including the
						emissions upstream in their supply chain.
					{/snippet}
				</ToggleButton>
				{#if !selection.sectoral.enabled}
					<ToggleButton
						bind:value={selection.subdivision}
						label="Subdivision"
						disabled={fetching || solutionLoading}
						urlParam={QUERY_PARAM_KEYS.subdivision}
					></ToggleButton>
					{#if !selection.subdivision}
						<Radio
							options={cumulationOptions}
							bind:value={selection.cumulation}
							label="Cumulation"
							disabled={fetching || solutionLoading}
							urlParam={QUERY_PARAM_KEYS.cumulation}
						></Radio>
					{/if}
				{/if}
			</FilterSection>
		{/if}
		{#if !solutionLoading && !hasSomeUnsetSolutions}
			<FilterSection title="Data Selection">
				{#if selection.sectoral.enabled}
					<Radio
						options={SECTORAL_SCOPE_OPTIONS}
						bind:value={selection.sectoral.scope}
						label="Scope"
						disabled={fetching || solutionLoading}
						urlParam={QUERY_PARAM_KEYS.sectoralScope}
						unsetIfInvalid
					>
						{#snippet helpText()}
							Direct: emissions of the production of the sector itself. Upstream: emissions embodied
							in the carriers consumed by the sector.
						{/snippet}
					</Radio>
					<Radio
						options={SECTORAL_GROUP_OPTIONS}
						bind:value={selection.sectoral.group}
						label="Subdivision"
						disabled={fetching || solutionLoading}
						urlParam={QUERY_PARAM_KEYS.sectoralGroup}
						unsetIfInvalid
					></Radio>
					<ToggleButton
						bind:value={selection.normalization}
						label="Normalization"
						disabled={fetching || solutionLoading}
					></ToggleButton>
					<MultiSelect
						bind:value={selection.sectoral.sectors}
						options={sectors}
						label="Sectors"
						placeholder="Select one or multiple sectors"
						error={sectors.length && !selection.sectoral.sectors.length
							? 'Please select at least one sector'
							: ''}
						disabled={fetching || solutionLoading}
					></MultiSelect>
					{#if sectoralTechnologies.length > 0}
						<MultiSelect
							bind:value={selection.sectoral.technologies}
							options={sectoralTechnologies}
							label="Technologies"
							placeholder="Select one or multiple technology"
							disabled={fetching || solutionLoading}
						></MultiSelect>
					{/if}
					{#if sectoralCarriers.length > 0}
						<MultiSelect
							bind:value={selection.sectoral.carriers}
							options={sectoralCarriers}
							label="Carriers"
							placeholder="Select one or multiple carriers"
							disabled={fetching || solutionLoading}
						></MultiSelect>
					{/if}
					<MultiSelect
						bind:value={selection.sectoral.locations}
						options={sectoralLocations}
						label="Locations"
						placeholder="Select one or multiple locations"
						error={sectoralLocations.length && !selection.sectoral.locations.length
							? 'Please select at least one location'
							: ''}
						disabled={fetching || solutionLoading}
					></MultiSelect>
				{:else if selection.subdivision}
					<Radio
						options={aggregationOptions}
						bind:value={selection.aggregation}
						label="Aggregation"
						disabled={fetching || solutionLoading}
					></Radio>
					<ToggleButton
						bind:value={selection.normalization}
						label="Normalization"
						disabled={fetching || solutionLoading}
					></ToggleButton>
					{#if selection.aggregation == 'location'}
						<MultiSelect
							bind:value={selection.locations}
							options={locations}
							label="Locations"
							placeholder="Select one or multiple locations"
							error={!selection.locations.length ? 'Please select at least one location' : ''}
							disabled={fetching || solutionLoading}
						></MultiSelect>
					{:else}
						{#if technologies.length > 0}
							<MultiSelect
								bind:value={selection.technologies}
								options={technologies}
								label="Technologies"
								placeholder="Select one or multiple technology"
								disabled={fetching || solutionLoading}
							></MultiSelect>
						{/if}
						{#if carriers.length > 0}
							<MultiSelect
								bind:value={selection.carriers}
								options={carriers}
								label="Carriers"
								placeholder="Select one or multiple carriers"
								disabled={fetching || solutionLoading}
							></MultiSelect>
						{/if}
					{/if}
				{/if}
				<MultiSelect
					bind:value={selection.years}
					options={years.map((year) => year.toString())}
					label="Years"
					placeholder="Select one or multiple years"
					error={!selection.years.length ? 'Please select at least one year' : ''}
					disabled={fetching || solutionLoading}
				></MultiSelect>
			</FilterSection>
		{/if}
	{/snippet}

	{#snippet buttons()}
		<ChartButtons charts={[chart as Chart]} downloadable></ChartButtons>
	{/snippet}

	{#snippet mainContent()}
		{#if solutionLoading || fetching || (selection.sectoral.enabled && sectoral.loading)}
			<Spinner></Spinner>
		{:else if hideMainContent}
			<!-- Main content is hidden -->
		{:else if selection.sectoral.enabled && sectoral.error}
			<ErrorMessage message={sectoral.error}></ErrorMessage>
		{:else if datasets.length == 0}
			<ErrorMessage message="No data available for the selection. filters"></ErrorMessage>
		{:else}
			<Chart
				type="bar"
				labels={selection.years.map((year) => year.toString())}
				getDatasets={() => datasets}
				getOptions={getPlotOptions}
				pluginOptions={plotPluginOptions}
				{plotName}
				{patterns}
				generateLabels={generateLabelsForSolutionComparison}
				resetLegendState={resetLegendStateForSolutionComparison}
				onClickLegend={onClickLegendForSolutionComparison}
				bind:this={chart}
			></Chart>
		{/if}
	{/snippet}
</DiagramPage>
