import { useEffect, useState } from "react";
import { Check, Download, FileSpreadsheet, LoaderCircle, Upload } from "lucide-react";
import { downloadXlsxScheduleTemplate, importXlsxSchedule, previewXlsxScheduleImport, type XlsxPreview } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useInvalidateAll } from "@/hooks/use-hr";
import { errorMessage } from "@/lib/hr";

function toBase64(file: File) {
  return file.arrayBuffer().then(buffer => {
    const bytes = new Uint8Array(buffer);
    let binary = "";
    for (let index = 0; index < bytes.length; index += 0x8000) {
      binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
    }
    return btoa(binary);
  });
}
const list = (items: unknown[], max = 8) => items.slice(0, max).map(item => String(item));

export function ExcelScheduleImport({ month, onImported }: { month: string; onImported: () => void }) {
  const invalidate = useInvalidateAll();
  const [file, setFile] = useState<File | null>(null);
  const [base64, setBase64] = useState("");
  const [preview, setPreview] = useState<XlsxPreview | null>(null);
  const [busy, setBusy] = useState<"download" | "preview" | "import" | "">("");
  const [error, setError] = useState("");
  const [result, setResult] = useState("");
  const [confirmMulti, setConfirmMulti] = useState(false);
  const [confirmEmployeeChanges, setConfirmEmployeeChanges] = useState(false);
  const [resultWarnings, setResultWarnings] = useState<string[]>([]);

  useEffect(() => {
    setFile(null); setBase64(""); setPreview(null); setResult(""); setError(""); setResultWarnings([]);
    setConfirmMulti(false); setConfirmEmployeeChanges(false);
  }, [month]);

  const downloadTemplate = async () => {
    setError(""); setBusy("download");
    try {
      const blob = await downloadXlsxScheduleTemplate({ month });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `restoran-hr-sablon-${month}.xlsx`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (e) { setError(errorMessage(e)); }
    finally { setBusy(""); }
  };

  const chooseFile = async (next: File | null) => {
    setFile(next); setBase64(""); setPreview(null); setResult(""); setError(""); setResultWarnings([]);
    setConfirmMulti(false); setConfirmEmployeeChanges(false);
    if (!next) return;
    if (!next.name.toLowerCase().endsWith(".xlsx")) { setFile(null); setError("Izaberite Excel .xlsx datoteku."); return; }
    if (next.size > 650_000) { setFile(null); setError("Datoteka je veća od 650 KB. Preuzmite novi obrazac iz aplikacije."); return; }
    try { setBase64(await toBase64(next)); }
    catch { setFile(null); setError("Nije moguće pročitati izabranu datoteku."); }
  };

  const inspect = async () => {
    if (!base64) return;
    setError(""); setResult(""); setBusy("preview");
    try { setPreview(await previewXlsxScheduleImport({ month, workbookBase64: base64 })); }
    catch (e) { setPreview(null); setError(errorMessage(e)); }
    finally { setBusy(""); }
  };

  const apply = async () => {
    if (!base64 || !preview?.canImport) return;
    setError(""); setResult(""); setBusy("import");
    try {
      const imported = await importXlsxSchedule({
        month, workbookBase64: base64,
        confirmMultiAssignment: confirmMulti,
        confirmEmployeeChanges,
      });
      setResult(imported.message);
      setResultWarnings(imported.warnings);
      invalidate();
      onImported();
    } catch (e) { setError(errorMessage(e)); }
    finally { setBusy(""); }
  };

  const needsMultiConfirmation = (preview?.conflicts.length ?? 0) > 0;
  const needsEmployeeConfirmation = (preview?.employeesToUpdate.length ?? 0) > 0;
  const canApply = !!preview?.canImport && (!needsMultiConfirmation || confirmMulti) &&
    (!needsEmployeeConfirmation || confirmEmployeeChanges) && !busy;

  return (
    <section className="mb-4 rounded-xl border bg-card p-4 shadow-sm" aria-label="Excel uvoz rasporeda">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-start gap-3">
          <div className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary"><FileSpreadsheet className="h-5 w-5" /></div>
          <div>
            <h2 className="text-sm font-semibold">Excel obrazac za zaposlene i raspored</h2>
            <p className="mt-1 max-w-3xl text-xs text-muted-foreground">
              Preuzmi obrazac za {month}, popuni listu zaposlenih i smene po sektorima, pa ga ovde pregledaj pre uvoza.
              Lični i platni podaci u datoteci su poverljivi.
            </p>
          </div>
        </div>
        <Button type="button" variant="outline" onClick={() => void downloadTemplate()} disabled={!!busy} data-testid="button-download-xlsx-template">
          {busy === "download" ? <LoaderCircle className="mr-1.5 h-4 w-4 animate-spin" /> : <Download className="mr-1.5 h-4 w-4" />}
          Preuzmi Excel obrazac
        </Button>
      </div>

      <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-end">
        <label className="flex-1 space-y-1.5 text-xs font-medium">
          Popunjen Excel obrazac (.xlsx)
          <Input type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            onChange={(event) => void chooseFile(event.target.files?.[0] ?? null)} data-testid="input-xlsx-schedule" />
        </label>
        <Button type="button" variant="outline" onClick={() => void inspect()} disabled={!base64 || !!busy} data-testid="button-preview-xlsx">
          {busy === "preview" ? <LoaderCircle className="mr-1.5 h-4 w-4 animate-spin" /> : <Upload className="mr-1.5 h-4 w-4" />}
          Pregledaj uvoz
        </Button>
      </div>

      {error && <div className="mt-3 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive" role="alert">{error}</div>}
      {result && <div className="mt-3 flex items-start gap-2 rounded-md border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs text-emerald-900" role="status"><Check className="mt-0.5 h-4 w-4 shrink-0" />{result}</div>}
      {!!resultWarnings.length && <ul className="mt-2 list-disc rounded-md border border-amber-300 bg-amber-50 px-8 py-2 text-xs text-amber-900">{resultWarnings.slice(0, 8).map((warning, index) => <li key={index}>{warning}</li>)}</ul>}

      {preview && (
        <div className="mt-4 space-y-3 border-t pt-3" data-testid="xlsx-import-preview">
          <div className="grid gap-2 text-xs sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-md bg-muted/60 p-2"><b>{preview.employeesToCreate.length}</b> novih profila</div>
            <div className="rounded-md bg-muted/60 p-2"><b>{preview.employeesToUpdate.length}</b> izmena profila</div>
            <div className="rounded-md bg-muted/60 p-2"><b>{preview.entries.length}</b> smena / odsustava</div>
            <div className="rounded-md bg-muted/60 p-2"><b>{preview.existingCells.length}</b> postojećih unosa biće preskočeno</div>
          </div>

          {!!preview.unknownNames.length && <div className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs">
            <b>Neprepoznati nadimci — preskočiće se:</b> {list(preview.unknownNames).join(", ")}
            {preview.unknownNames.length > 8 ? ` i još ${preview.unknownNames.length - 8}` : ""}
          </div>}
          {!!preview.existingCells.length && <div className="rounded-md border bg-muted/40 px-3 py-2 text-xs">
            Postojeći raspored se ne prepisuje; unosi za već popunjene dane biće preskočeni.
          </div>}
          {!!preview.issues.length && <div className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive">
            <b>Ispravite obrazac pre uvoza:</b><ul className="mt-1 list-disc pl-4">{list(preview.issues).map((item, index) => <li key={index}>{item}</li>)}</ul>
          </div>}
          {needsMultiConfirmation && <div className="space-y-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs">
            <ul className="list-disc pl-4">{list(preview.conflicts).map((item, index) => <li key={index}>{item}</li>)}</ul>
            <label className="flex cursor-pointer items-start gap-2">
              <input type="checkbox" checked={confirmMulti} onChange={e => setConfirmMulti(e.target.checked)} className="mt-0.5" />
              Potvrđujem da su ove višestruke dodele zaposlenog istog dana namerne.
            </label>
          </div>}
          {needsEmployeeConfirmation && <label className="flex cursor-pointer items-start gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs">
            <input type="checkbox" checked={confirmEmployeeChanges} onChange={e => setConfirmEmployeeChanges(e.target.checked)} className="mt-0.5" />
            Potvrđujem izmene postojećih profila, uključujući podatke o zaradi/prevozu ako su promenjeni u tabeli.
          </label>}
          <div className="flex justify-end">
            <Button type="button" onClick={() => void apply()} disabled={!canApply} data-testid="button-import-xlsx">
              {busy === "import" ? <LoaderCircle className="mr-1.5 h-4 w-4 animate-spin" /> : <Check className="mr-1.5 h-4 w-4" />}
              Uvezi bez prepisivanja postojećeg rasporeda
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
