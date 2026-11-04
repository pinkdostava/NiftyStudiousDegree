import { useEffect, useRef, useState, type ComponentProps } from 'react';
import { Input } from '@/components/ui/input';

type DateInputProps = Omit<ComponentProps<typeof Input>, 'type' | 'value' | 'onChange' | 'min' | 'max'> & {
  value: string;
  onChange: (value: string) => void;
  min?: string;
  max?: string;
};

function parseDateInput(value: string): string | undefined {
  const trimmed = value.trim();
  let day: number;
  let month: number;
  let year: number;

  const digits = /^(\d{2})(\d{2})(\d{4})$/.exec(trimmed);
  const separated = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/.exec(trimmed);
  const match = separated ?? digits;
  if (!match) return undefined;

  if (separated) {
    day = Number(match[1]);
    month = Number(match[2]);
    year = Number(match[3]);
  } else {
    day = Number(match[1]);
    month = Number(match[2]);
    year = Number(match[3]);
  }

  if (year < 1 || month < 1 || month > 12) return undefined;
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (day < 1 || day > daysInMonth) return undefined;

  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function displayDate(value: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  return match ? `${match[3]}.${match[2]}.${match[1]}` : '';
}

function validationMessage(value: string, min?: string, max?: string): string {
  if (!value.trim()) return '';
  const parsed = parseDateInput(value);
  if (!parsed) return 'Unesite ispravan datum redom: dan, mesec, godina (DD.MM.GGGG).';
  if (min && parsed < min) return `Datum ne može biti pre ${displayDate(min)}.`;
  if (max && parsed > max) return `Datum ne može biti posle ${displayDate(max)}.`;
  return '';
}

export function DateInput({ value, onChange, min, max, ...props }: DateInputProps) {
  const [draft, setDraft] = useState(() => displayDate(value));
  const [touched, setTouched] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const error = validationMessage(draft, min, max);

  useEffect(() => {
    setDraft(displayDate(value));
  }, [value]);

  const updateValidity = (input: HTMLInputElement, nextValue: string) => {
    input.setCustomValidity(validationMessage(nextValue, min, max));
  };

  return (
    <div className="w-full">
      <Input
        {...props}
        ref={inputRef}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        maxLength={10}
        placeholder="DD.MM.GGGG"
        title="Unesite dan, mesec, godinu (DD.MM.GGGG)"
        value={draft}
        aria-invalid={touched && Boolean(error)}
        onChange={(event) => {
          const nextValue = event.currentTarget.value.slice(0, 10);
          setDraft(nextValue);
          updateValidity(event.currentTarget, nextValue);
          const message = validationMessage(nextValue, min, max);
          if (!nextValue.trim()) onChange('');
          else if (!message) {
            const parsed = parseDateInput(nextValue);
            if (parsed) {
              setDraft(displayDate(parsed));
              onChange(parsed);
            }
          }
        }}
        onBlur={(event) => {
          setTouched(true);
          updateValidity(event.currentTarget, event.currentTarget.value);
          props.onBlur?.(event);
        }}
      />
      {touched && error && <p className="mt-1 text-xs text-destructive" role="alert">{error}</p>}
    </div>
  );
}
