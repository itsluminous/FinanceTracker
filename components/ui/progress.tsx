import * as React from 'react';

import { cn } from '@/lib/utils';

/**
 * A progress bar without a Radix dependency: a div with role progressbar and the
 * aria values a screen reader needs. Give it an aria-label or aria-labelledby.
 */
const Progress = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement> & { value?: number | null }>(
  ({ className, value, ...props }, ref) => {
    const v = Math.max(0, Math.min(100, value ?? 0));
    return (
      <div
        ref={ref}
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(v)}
        className={cn('relative h-4 w-full overflow-hidden rounded-full bg-secondary', className)}
        {...props}
      >
        <div className="h-full w-full flex-1 bg-primary transition-all" style={{ transform: `translateX(-${100 - v}%)` }} />
      </div>
    );
  },
);
Progress.displayName = 'Progress';

export { Progress };
