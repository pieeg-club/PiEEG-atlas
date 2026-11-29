import {
  createVisualFieldMapStore,
  syncVisualFieldMap,
  visualFieldMapOpen,
} from '../lib/state/visual-field-map.svelte.ts';
import { createBodyMapStore, syncBodyMap } from '../lib/state/body-map.svelte.ts';
import { flushSync } from 'svelte';
import { DATA_BASE } from '../../build/site.ts';
import { createCoordinatePlacement } from '../lib/controller/coordinates.ts';
import { createAnatomyCommands } from '../lib/controller/anatomy.svelte.ts';
import type { AppContext } from '../lib/controller/context.ts';
import { createExcursions, syncRouteGhost } from '../lib/controller/excursion.svelte.ts';
import type { SceneReader } from '../lib/controller/excursion.svelte.ts';
import { installKeymap } from '../lib/controller/keymap.ts';
import { createLinks } from '../lib/controller/links.ts';
import type { Links } from '../lib/controller/links.ts';
import type { PublishedAnatomies } from '../lib/core/assets/published-anatomy.ts';
import { createCatalog } from '../lib/core/catalog/catalog.ts';
import { loadClinicalCatalog } from '../lib/core/clinical/load.ts';
import { createCoordinateSpaces } from '../lib/core/coordinates/spaces.ts';
import { isIndependentTractReference } from '../lib/core/diffusion/presentation.ts';
import { failureNotice } from '../lib/core/i18n/errors.ts';
import { loadTemplateCopy, t } from '../lib/core/i18n/index.ts';
import { loadCircuitCatalog } from '../lib/core/learning/load.ts';
import type { ReaderState } from '../lib/core/state/reader-state.ts';
import { createSceneCommands } from '../lib/core/state/scene-commands.ts';
import type { Engine } from '../lib/engine/api.ts';
import { createCatalogStore } from '../lib/state/catalog.svelte.ts';
import {
  createEngineSync,
  syncLessonTract,
  syncPaint,
  syncStrokeCases,
  syncPresentation,
} from '../lib/state/engine-sync.svelte.ts';
import { createCortexHold } from '../lib/state/cortex-hold.svelte.ts';
import { createMapOverlap } from '../lib/state/map-overlap.svelte.ts';
import { createLesionStore } from '../lib/state/lesion.svelte.ts';
import { createStrokeCasesStore } from '../lib/state/stroke-cases.svelte.ts';
import { createCorticalLayersStore } from '../lib/state/cortical-layers.svelte.ts';
import { createRegionThicknessStore } from '../lib/state/cortical-thickness.svelte.ts';
import { createUserMapStore } from '../lib/state/user-map.svelte.ts';
import { createLiveEegStore } from '../lib/state/live-eeg.svelte.ts';
import { createHighlights, showOverLift } from '../lib/state/highlights.svelte.ts';
import { highlightStatus } from '../lib/core/state/paint.ts';
import { createLink } from '../lib/state/link.svelte.ts';
import { createLessonStore } from '../lib/state/session.svelte.ts';
import { announceView, createView } from '../lib/state/view.svelte.ts';
import { FOCUS_TARGETS, rescueFocus } from '../lib/ui/focus.ts';
import { effectRoot } from './application.svelte.ts';
import type { App, World } from './application.svelte.ts';

/**
 * The stores over the engine and every controller, built once and shared: the scene commands'
 * intent counter, the excursions' remembered scenes and the link writer are each state that two
 * instances would split. What lives in the regions is reached through `app.ports`. The engine is
 * the world's from here on: disposing the app disposes it, even if this rejects.
 */
export async function composeWorld(
  app: App,
  engine: Engine,
  published: PublishedAnatomies,
): Promise<World> {
  app.defer(() => engine.dispose());
  const { session, language, keyPreference, stage, ports } = app;
  const { model, sections, camera } = engine;
  const { domains } = model;
  if (!domains) {
    throw new Error('This build publishes no neuropsychological domains for the Functions tab.');
  }
  const regions = createCatalog(model.manifest, session.state.lang, model.cabNp, domains.units);
  // The default brain must hold everything the catalogs name; another may lack some of it.
  const complete = model.manifest.anatomy.id === published.default;
  if (!complete) await loadTemplateCopy();
  const clinical = await loadClinicalCatalog(model.manifest, domains.units, complete);
  const circuits = await loadCircuitCatalog(model.manifest, clinical, complete);
  // Each space's field is published beside the manifest the engine opened (boot.ts).
  const spaces = model.manifest.coordinate_spaces;
  const coordinates = spaces
    ? createCoordinateSpaces(
        spaces,
        new URL(`${DATA_BASE}models/${model.manifest.anatomy.id}/`, globalThis.location.href),
      )
    : null;

  // The scene commands read the session through `assemble`, which the store replaces with `state`.
  const commands = createSceneCommands({
    model,
    sections,
    session: {
      notify: session.notify,
      resolveNotice: session.resolveNotice,
      setSwitching: session.setSwitching,
      endSwitching: session.endSwitching,
      assemble: (modelState) => ({ ...modelState, ...session.state }),
    },
    // The stores are already current when a command returns.
    render() {},
  });

  let links: Links;
  // The scene a link's lesson found, handed to `holdBeforeLesson`, which captures through the reader.
  let handedScene: ReaderState | null = null;

  const { value: world, stop } = effectRoot(() => {
    const engineState = createEngineSync(engine);
    const lesson = createLessonStore(circuits);
    const view = createView({
      engine: engineState,
      session,
      lesson,
      anatomy: model.manifest.anatomy.id,
      referenceAnatomy: engine.tracts.anatomy,
    });
    // One see-through hold for everything drawn inside the cortex: a lesion's tract, stroke cases.
    const cortexHold = createCortexHold({
      get opacity() {
        return engine.model.settings.cortexOpacity;
      },
      setOpacity: (opacity) => engine.model.setCortexOpacity(opacity),
    });
    const lesion = createLesionStore({
      lesion: engine.lesion,
      cortex: { hold: cortexHold, seeThrough: engine.tracts.defaultOpacity },
      associations: clinical.associations,
      domains,
      deficitGroup: (id) => clinical.get(id).group,
    });
    const seeThrough = model.manifest.appearance.see_through_opacity;
    if (seeThrough === undefined) throw new Error('This build publishes no see-through opacity.');
    const strokeCases = createStrokeCasesStore({
      engine: engine.strokeCases,
      display: {
        hold: cortexHold,
        seeThrough,
        get color() {
          return engine.model.settings.surfaceColor;
        },
        setColor: (color) =>
          void engine.sections
            .setSurfaceColor(color)
            .catch((error: unknown) => console.error(error)),
      },
    });
    const userMap = createUserMapStore({
      engine: engine.userMap,
      display: {
        get color() {
          return engine.model.settings.surfaceColor;
        },
        setColor: (color) =>
          void engine.sections
            .setSurfaceColor(color)
            .catch((error: unknown) => console.error(error)),
      },
    });
    const liveEeg = createLiveEegStore({
      engine: engine.liveEeg,
      display: {
        get color() {
          return engine.model.settings.surfaceColor;
        },
        setColor: (color) =>
          void engine.sections
            .setSurfaceColor(color)
            .catch((error: unknown) => console.error(error)),
      },
    });
    const modelDirectory = new URL(
      `${DATA_BASE}models/${model.manifest.anatomy.id}/`,
      globalThis.location.href,
    );
    // Published beside the manifest; downloaded when a cortical region's measurements first open.
    const thicknessFile = model.manifest.cortical_thickness?.file;
    const regionThickness = createRegionThicknessStore({
      url: thicknessFile ? new URL(thicknessFile, modelDirectory) : null,
      regions: model.regions,
    });
    // Published beside the manifest; downloaded when a cortical region's sheet first asks.
    const layersFile = model.manifest.cortical_layers?.file;
    const corticalLayers = createCorticalLayersStore({
      url: layersFile
        ? new URL(
            layersFile,
            new URL(`${DATA_BASE}models/${model.manifest.anatomy.id}/`, globalThis.location.href),
          )
        : null,
      regions: model.regions,
    });
    // Drawn by the same sources as the paint, so they are set aside exactly when evidence is shown.
    const highlights = createHighlights({
      status: () =>
        highlightStatus(view.current, {
          domains,
          clinical,
          lesion: lesion.paint,
          connectivity: model.connectivity,
          disorders: model.disorders,
          layers: corticalLayers.data,
          mapsDrawn: userMap.drawnMaps.length,
        }),
      showPaint: () => showOverLift(session, lesion),
    });
    syncPaint(model, view, {
      domains,
      clinical,
      lesion,
      connectivity: model.connectivity,
      disorders: model.disorders,
      layers: corticalLayers,
      userMap,
      highlights,
    });
    const mapOverlap = createMapOverlap({ engine: engine.userMap, view, userMap, domains });
    syncStrokeCases(view, strokeCases);
    syncPresentation(engine, view, engineState);
    syncLessonTract(engine.tracts, view, circuits, (error) => commands.fail('streamlines', error));
    syncRouteGhost(model, view, circuits);
    const visualFieldMap = createVisualFieldMapStore(lesson);
    syncVisualFieldMap(engine.visualField, view, visualFieldMap);
    const bodyMap = createBodyMapStore();
    syncBodyMap(engine.bodyMap, view, bodyMap, (error) => commands.fail('bodyMap', error));
    const catalog = createCatalogStore(regions, view);
    // Before the first restore: a link that loads hidden regions then says their count once.
    const speech = announceView(view, (region, current) => regions.label(region.id, current).name);
    const link = createLink({
      engine,
      view,
      lesion,
      strokeCases,
      highlights,
      write: () => links.write(),
    });
    const context: AppContext = { engine, engineState, session, lesson, view, catalog, link };

    const reader: SceneReader = {
      capture: () => handedScene ?? links.captureReaderState(),
      apply: (target, current) => links.applyReaderState(target, current),
    };
    const excursions = createExcursions(context, {
      anatomy: regions,
      domains,
      clinical,
      circuits,
      commands,
      reader,
      shell: ports,
      mri: { show: ports.showMri, openPreparedPlane: ports.openPreparedPlane },
      panels: {
        openFunction: ports.openFunction,
        openDeficit: ports.openDeficit,
        openMri: ports.openLessonMri,
      },
      render: flushSync,
      lesion,
      strokeCases,
    });
    const anatomy = createAnatomyCommands(context, {
      commands,
      reader,
      ui: {
        showDetail: ports.showDetail,
        showDetailInPlace: ports.showDetailInPlace,
        showList: ports.showList,
        revealOnSelect: ports.revealOnSelect,
        readingPlace: ports.readingPlace,
        restoreReadingPlace: ports.restoreReadingPlace,
        markReadingPlace: ports.markReadingPlace,
        dismissHelp: stage.retireHint,
      },
      chooseExplorer: excursions.chooseExplorer,
      frameLandmark: excursions.focusLandmark,
      afterReset: excursions.afterReset,
      displayBaseline: () => excursions.displayBaseline,
      cortexSurface: userMap,
    });
    links = createLinks({
      engine,
      session,
      lesson,
      view,
      lesion,
      strokeCases,
      highlights,
      coordinates,
      link,
      commands,
      clinical,
      circuits,
      hooks: {
        chooseExplorer: excursions.chooseExplorer,
        tractsExcursionOpen: () => excursions.tractsHeld,
        keepTracts: excursions.keepTracts,
        forgetScenes: excursions.forget,
        rememberLessonScene(scene) {
          handedScene = scene;
          try {
            excursions.holdBeforeLesson();
          } finally {
            handedScene = null;
          }
        },
        openLandmark: excursions.openLandmark,
        holdRoute: excursions.holdRoute,
        routeOpacity: () => excursions.routeOpacity,
        revealInTree(id) {
          const group = catalog.groups.find((entry) =>
            entry.rows.some((row) => row.region.id === id),
          );
          if (group && !view.current.expanded.has(group.key)) session.toggleGroup(group.key);
        },
        showDetail: ports.showDetailInPlace,
        openFunction: ports.openFunction,
        openDeficit: ports.openDeficit,
        showTracts: ports.showTracts,
      },
      followLanguage: language.follow,
      defaultAnatomy: published.default,
      page: globalThis,
      embedded: app.embed !== null,
    });
    return {
      ...context,
      anatomies: published.anatomies,
      regions,
      clinical,
      circuits,
      commands,
      anatomy,
      excursions,
      links,
      speech,
      lesion,
      strokeCases,
      userMap,
      liveEeg,
      highlights,
      corticalLayers,
      regionThickness,
      mapOverlap,
      visualFieldMap,
      bodyMap,
      coordinates:
        coordinates &&
        createCoordinatePlacement({
          coordinates,
          lesion,
          engine,
          commands,
          ui: {
            showAnatomy() {
              excursions.chooseExplorer('anatomy');
              anatomy.selectRegion(null);
            },
            showDetail() {
              flushSync();
              ports.showDetailInPlace();
            },
            showView(name) {
              if (!session.setView(name)) throw new Error(`Unknown view: ${name}`);
            },
            sayLesionReplaced() {
              session.notify({
                kind: 'info',
                text: t(session.state.lang, 'coordinate').replacedLesion,
                action: 'restore-lesion',
              });
            },
            sayLesionRestored() {
              session.notify(null);
              session.notify({
                kind: 'info',
                text: t(session.state.lang, 'coordinate').lesionRestored,
              });
            },
          },
        }),
    };
  });
  app.defer(stop);

  const { view } = world;
  app.defer(
    engine.on('contextLost', () => session.setContextLost()),
    engine.on('contextRestored', () => session.setContextRestored()),
    // A download the model started by itself failed: the white-matter envelopes.
    engine.on('loadError', (error) =>
      session.notify(failureNotice(error, session.state.lang, 'whiteMatter')),
    ),
    engine.on('pick', ({ id }) => world.anatomy.pickRegion(id)),
    engine.on('visualFieldPoint', ({ reading, visualArea }) =>
      world.visualFieldMap.read(reading, visualArea),
    ),
    engine.on('eegPlacementPoint', (ev) => world.liveEeg.handlePlacementPoint(ev)),
    // Deficits' index opens its own report. Elsewhere the report is Anatomy's detail. An open lesson
    // stays in front, and a phone's sheet stays down. Show the report reaches it from either place.
    engine.on('lesionPoint', ({ point }) => {
      const { explorer, lesson, selectedDeficit } = view.current;
      if (explorer === 'circuits' && lesson.circuit) {
        world.lesion.place(point);
        return;
      }
      if (explorer !== 'deficits' || selectedDeficit) world.excursions.chooseExplorer('anatomy');
      world.anatomy.selectRegion(null);
      world.lesion.place(point);
      flushSync();
      ports.showDetailInPlace();
    }),
    // The keys act once the model has loaded, never during a failed start.
    installKeymap({
      canvas: engine.canvas,
      state() {
        const {
          explorer,
          selectedRegion,
          selectedFunction,
          selectedDeficit,
          cortexVisible,
          internalVisible,
          spinalCordVisible,
          hemisphere,
          exploded,
          namesShown,
          dissectionCanUndo,
        } = view.current;
        return {
          explorer,
          selectedRegion,
          selectedFunction,
          selectedDeficit,
          cortexVisible,
          internalVisible,
          spinalCordVisible,
          hemisphere,
          exploded,
          namesShown,
          explodable: !visualFieldMapOpen(view.current),
          singleKeys: keyPreference.enabled,
          mprOpen: ports.mprOpen(),
          shortcutsOpen: ports.shortcutsOpen(),
          focusInDetail: ports.focusInDetail(),
          tractReferenceActive: isIndependentTractReference(view.current),
          dissectionCanUndo,
        };
      },
      commands: {
        back: ports.back,
        clearSelection: () => void world.anatomy.clearSelection(),
        closeFunction: world.excursions.closeFunction,
        closeDeficit: world.excursions.closeDeficit,
        rescueFocus: () => void rescueFocus(FOCUS_TARGETS.activeTab),
        toggleShortcuts: ports.toggleShortcuts,
        showList: ports.showList,
        focusSearch: ports.focusSearch,
        walkTree: ports.walkTree,
        chooseView(name, options) {
          stage.retireHint();
          if (!session.setView(name)) throw new Error(`Unknown view: ${name}`);
          camera.applyView(name, options);
        },
        openMpr: ports.openMpr,
        closeMpr: ports.closeMpr,
        toggleFocus: world.anatomy.toggleFocus,
        isolateSelection: world.anatomy.isolateSelection,
        setCortexVisible: world.anatomy.setCortexVisible,
        setInternalVisible: world.anatomy.setInternalVisible,
        setSpinalCordVisible: (visible) => void world.anatomy.setSpinalCordVisible(visible),
        setHemisphere: world.anatomy.setHemisphere,
        setExploded: (exploded) => void world.anatomy.setExploded(exploded),
        setNamesShown: session.setNamesShown,
        // The engine remembers the zoom after each (E7), as the legacy keys did.
        orbitBy: camera.orbitBy,
        panBy: camera.panBy,
        dolly: camera.dolly,
        undoDissection: world.anatomy.undoDissection,
      },
    }),
  );
  return world;
}
