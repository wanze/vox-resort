import { useId, type ReactNode } from 'react';
import {
  armedBrush,
  armedLand,
  armedRemove,
  BULLDOZER,
  type BuildTool,
} from '../../build/domain/buildTool';
import { TERRAIN_BRUSHES, type TerrainBrush } from '../../build/domain/terrainBrush';
import { TOOL_ART, type ToolArtKey } from '../../build/domain/toolArt';
import { LAND_TOOL, landToolLabel } from '../../land/components/landTool';
import type { LandView } from '../../land/domain/landRights';
import type { PreviewLookup } from './BuildPalette';

export interface BuildToolsProps {
  readonly tool: BuildTool | null;
  readonly onToolChange: (tool: BuildTool | null) => void;
  readonly land: LandView | null;
  readonly preview: PreviewLookup;
}

function ToolButton(props: {
  readonly label: string;
  readonly title: string;
  readonly pressed: boolean;
  readonly onPress: () => void;
  readonly children: ReactNode;
}) {
  return (
    <button
      type="button"
      className="hud-build-tool"
      aria-pressed={props.pressed}
      aria-label={props.label}
      title={props.title}
      onClick={props.onPress}
    >
      <span className="hud-build-tool-art" aria-hidden="true">
        {props.children}
      </span>
    </button>
  );
}

// The glyph stands in until `pnpm preview` has drawn the tool, as a swatch does for a model.
// A mark rides on the picture where the voxels alone are too small to say which way: at button
// size a raised block and a pit are a few pixels apart.
function ToolPicture(props: {
  readonly preview: PreviewLookup;
  readonly art: ToolArtKey;
  readonly glyph: string;
  readonly marked?: boolean;
}) {
  const picture = props.preview(TOOL_ART[props.art]);
  if (!picture) return props.glyph;
  return (
    <>
      <img src={picture} alt="" draggable={false} />
      {props.marked ? <span className="hud-build-tool-mark">{props.glyph}</span> : null}
    </>
  );
}

const SHAPING: ReadonlySet<TerrainBrush> = new Set(['raise', 'lower']);

const BRUSH_GROUPS = [
  { title: 'Terrain', brushes: TERRAIN_BRUSHES.filter((each) => SHAPING.has(each.id)) },
  { title: 'Surface', brushes: TERRAIN_BRUSHES.filter((each) => !SHAPING.has(each.id)) },
];

// A tray with its name over it, so the toolbar reads as three kinds of tool, not a row of eight.
function ToolGroup({ title, children }: { readonly title: string; readonly children: ReactNode }) {
  const id = useId();
  return (
    <div className="hud-build-tools-group" role="group" aria-labelledby={id}>
      <span className="ui-label hud-build-tools-title" id={id}>
        {title}
      </span>
      <div className="hud-build-tools-tray">{children}</div>
    </div>
  );
}

export function BuildTools({ tool, onToolChange, land, preview }: BuildToolsProps) {
  const brush = armedBrush(tool);
  const removing = armedRemove(tool);
  const claiming = armedLand(tool);
  const toggle = (pressed: boolean, next: BuildTool) => (): void =>
    onToolChange(pressed ? null : next);

  return (
    <div className="hud-build-tools" role="toolbar" aria-label="Tools">
      {BRUSH_GROUPS.map((group) => (
        <ToolGroup key={group.title} title={group.title}>
          {group.brushes.map((each) => (
            <ToolButton
              key={each.id}
              label={each.label}
              title={`${each.label} — ${each.hint}, drag to work a run`}
              pressed={brush === each.id}
              onPress={toggle(brush === each.id, { kind: 'terrain', brush: each.id })}
            >
              <ToolPicture
                preview={preview}
                art={each.id}
                glyph={each.glyph}
                marked={SHAPING.has(each.id)}
              />
            </ToolButton>
          ))}
        </ToolGroup>
      ))}
      <ToolGroup title="Plot">
        <ToolButton
          label={BULLDOZER.label}
          title={`${BULLDOZER.label} — ${BULLDOZER.hint}, drag to clear a run`}
          pressed={removing}
          onPress={toggle(removing, { kind: 'remove' })}
        >
          <ToolPicture preview={preview} art="remove" glyph={BULLDOZER.glyph} />
        </ToolButton>
        {land && land.forSale > 0 ? (
          <ToolButton
            label={landToolLabel(land)}
            title={`${landToolLabel(land)} — ${LAND_TOOL.hint}`}
            pressed={claiming}
            onPress={toggle(claiming, { kind: 'land' })}
          >
            <ToolPicture preview={preview} art="land" glyph={LAND_TOOL.glyph} />
          </ToolButton>
        ) : null}
      </ToolGroup>
    </div>
  );
}
