import { ImageResponse } from 'next/og';
import { APP_ICON_BACKGROUND, APP_ICON_GLYPH } from '@/lib/app-icon';

// Rendered once at build time into the static export.
export const dynamic = 'force-static';

// Image metadata
export const size = {
  width: 180,
  height: 180,
};
export const contentType = 'image/png';

// Image generation
export default function AppleIcon() {
  return new ImageResponse(
    (
      <div
        style={{
          fontSize: 140,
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
