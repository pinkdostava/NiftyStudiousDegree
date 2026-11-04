import { useState } from 'react';
import { Check, ChevronsUpDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';

export type SearchableOption = {
  value: string;
  label: string;
  searchText?: string;
  description?: string;
  disabled?: boolean;
};

export function normalizeSearchText(value: string) {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLocaleLowerCase('sr-Latn')
    .trim();
}

export function SearchableSelect({
  value,
  onValueChange,
  options,
  placeholder = 'Izaberite',
  searchPlaceholder = 'Pretraži po imenu…',
  emptyText = 'Nema rezultata.',
  className,
  disabled = false,
  testId,
  inputTestId,
}: {
  value: string;
  onValueChange: (value: string) => void;
  options: SearchableOption[];
  placeholder?: string;
  searchPlaceholder?: string;
  emptyText?: string;
  className?: string;
  disabled?: boolean;
  testId?: string;
  inputTestId?: string;
}) {
  const [open, setOpen] = useState(false);
  const selected = options.find((option) => option.value === value);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          disabled={disabled || options.length === 0}
          className={cn('w-full justify-between font-normal', className)}
          data-testid={testId}
        >
          <span className={cn('truncate', !selected && 'text-muted-foreground')}>
            {selected?.label ?? placeholder}
          </span>
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" side="bottom" className="w-[var(--radix-popover-trigger-width)] p-0">
        <Command
          className="h-auto"
          filter={(itemValue, search) => {
            const query = normalizeSearchText(search);
            return !query || normalizeSearchText(itemValue).includes(query) ? 1 : 0;
          }}
        >
          <CommandInput
            autoFocus
            placeholder={searchPlaceholder}
            aria-label={searchPlaceholder}
            data-testid={inputTestId}
          />
          <CommandList className="max-h-[50dvh] overflow-y-auto overscroll-contain touch-pan-y">
            <CommandEmpty>{emptyText}</CommandEmpty>
            <CommandGroup>
              {options.map((option) => (
                <CommandItem
                  key={option.value}
                  value={`${option.searchText ?? option.label} ${option.value}`}
                  disabled={option.disabled}
                  onSelect={() => {
                    onValueChange(option.value);
                    setOpen(false);
                  }}
                >
                  <Check className={cn('mr-2 h-4 w-4', value === option.value ? 'opacity-100' : 'opacity-0')} />
                  <span className="min-w-0">
                    <span className="block truncate">{option.label}</span>
                    {option.description && (
                      <span className="block truncate text-xs text-muted-foreground">{option.description}</span>
                    )}
                  </span>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
