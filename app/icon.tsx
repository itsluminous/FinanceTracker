import { ImageResponse } from 'next/og';
import { APP_ICON_GLYPH } from '@/lib/app-icon';

// Rendered once at build time into the static export.
export const dynamic = 'force-static';

// Image metadata
export const size = {
  width: 32,
  height: 32,
};
export const contentType = 'image/png';

// Image generation
export default function Icon() {
  return new ImageResponse(
    (
      <div
        style={{
          fontSize: 24,
          background: 'transparent',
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
