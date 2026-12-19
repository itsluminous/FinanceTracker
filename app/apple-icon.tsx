import { ImageResponse } from 'next/og';
import {
  APP_ICON_BACKGROUND,
  APP_ICON_GLYPH,
  APP_ICON_TILE_GLYPH_SIZE,
  APP_ICON_TILE_SIZE,
} from '@/lib/app-icon';

// Rendered once at build time into the static export.
export const dynamic = 'force-static';

// Image metadata
export const size = {
  width: APP_ICON_TILE_SIZE,
  height: APP_ICON_TILE_SIZE,
};
export const contentType = 'image/png';

// Image generation
export default function AppleIcon() {
  return new ImageResponse(
    (
      <div
        style={{
          fontSize: APP_ICON_TILE_GLYPH_SIZE,
          background: APP_ICON_BACKGROUND,
          width: '100%',
          height: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        {APP_ICON_GLYPH}
      </div>
    ),
    {
      ...size,
    }
  );
}
