'use client';

import * as React from 'react';

import { cn } from '@/lib/utils';

/**
 * A radio group on native inputs, without a Radix dependency. The browser gives
 * arrow-key movement, one tab stop and the radio role. Each item needs a Label
 * with htmlFor set to its id.
 */
interface GroupContext {
  name: string;
  value: string;
  onValueChange: (v: string) => void;
}
const Ctx = React.createContext<GroupContext | null>(null);

function RadioGroup({
  value,
  onValueChange,
  className,
  children,
  ...props
}: Omit<React.HTMLAttributes<HTMLDivElement>, 'onChange'> & { value: string; onValueChange: (v: string) => void }) {
  const name = React.useId();
  return (
    <Ctx.Provider value={{ name, value, onValueChange }}>
      <div role="radiogroup" className={cn('grid gap-2', className)} {...props}>
        {children}
      </div>
    </Ctx.Provider>
  );
}

function RadioGroupItem({ value, className, ...props }: Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type' | 'checked' | 'onChange'> & { value: string }) {
  const g = React.useContext(Ctx);
  if (!g) throw new Error('RadioGroupItem outside RadioGroup');
  return (
    <input
      type="radio"
      name={g.name}
      value={value}
      checked={g.value === value}
      onChange={() => g.onValueChange(value)}
      className={cn('h-4 w-4 shrink-0 accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2', className)}
      {...props}
    />
  );
}

export { RadioGroup, RadioGroupItem };
