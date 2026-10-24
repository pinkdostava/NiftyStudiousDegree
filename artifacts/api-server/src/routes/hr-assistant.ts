import { Router, type IRouter } from "express";
import { PlanHrAssistantBody, PlanHrAssistantResponse } from "@workspace/api-zod";
import { openai } from "@workspace/integrations-openai-ai-server";
import { records } from "../lib/hr-store";
import { HrError } from "../lib/hr-store";

const router: IRouter = Router();
const requestsByUser = new Map<string, { windowStart: number; count: number }>();
const MAX_REQUESTS_PER_HOUR = 30;
const WINDOW_MS = 60 * 60 * 1000;

function belgradeToday() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Belgrade",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

router.post("/assistant/plan", async (req, res): Promise<void> => {
  const parsed = PlanHrAssistantBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Poruka nije u ispravnom formatu." });
    return;
  }

  const messages = parsed.data.messages;
  if (messages[messages.length - 1]?.role !== "user") {
    res.status(400).json({ error: "Poslednja poruka mora biti korisnička poruka." });
    return;
  }
  if (messages.reduce((sum, message) => sum + message.content.length, 0) > 9000) {
    res.status(413).json({ error: "Razgovor je predugačak. Započnite novi razgovor." });
    return;
  }

  const now = Date.now();
  const usage = requestsByUser.get(req.hr.userId);
  if (usage && now - usage.windowStart < WINDOW_MS && usage.count >= MAX_REQUESTS_PER_HOUR) {
    res.status(429).json({ error: "Dostignut je privremeni limit AI zahteva. Pokušajte ponovo kasnije." });
    return;
  }
  requestsByUser.set(req.hr.userId, usage && now - usage.windowStart < WINDOW_MS
    ? { ...usage, count: usage.count + 1 }
    : { windowStart: now, count: 1 });
  if (requestsByUser.size > 1000) {
    for (const [userId, item] of requestsByUser) {
      if (now - item.windowStart >= WINDOW_MS) requestsByUser.delete(userId);
    }
  }

  const all = await records();
  const departments = all
    .filter((record) => record.kind === "departments")
    .map((record) => record.name);
  const shifts = all
    .filter((record) => record.kind === "shiftTypes")
    .map((record) => ({
      name: record.name,
      code: record.code,
      category: record.category,
      start: record.start,
      end: record.end,
    }));

  const systemPrompt = [
    "Ti si AI pomoćnik privatne HR aplikacije restorana. Odgovaraj na srpskom jeziku latinicom.",
    "Pomažeš isključivo da se pripreme predlozi za raspored ili unos novog zaposlenog. Ne izvršavaš upise.",
    "Vrati samo validan JSON objekat oblika {\"reply\":\"...\",\"actions\":[]} i ne dodaj Markdown.",
    "Svaka akcija mora koristiti samo type schedule ili employee i samo polja iz dozvoljene strukture.",
    "schedule polja: employeeNickname, date (YYYY-MM-DD), departmentName, category (work/off/vacation/sick/other), shiftCode, plannedStart, plannedEnd, extraPlannedMinutes.",
    "employee polja: firstName, lastName, nickname, departmentName, hiredAt (YYYY-MM-DD), positionName.",
    "Za radnu smenu traži nadimak, datum, sektor i smenu ili vreme početka i kraja. Za odsustvo/slobodan dan traži nadimak, datum, sektor i kategoriju.",
    "Za novog zaposlenog traži ime, prezime, nadimak, postojeći sektor i datum zaposlenja. Ne izmišljaj nedostajuće vrednosti.",
    "Ako nedostaje podatak ili postoji više tumačenja, objasni šta nedostaje u reply i vrati praznu listu actions.",
    "Ako je zahtev za izmenu plate, bankovnog računa, kontakt podataka, ugovora, dokumenta ili zdravstvenih podataka, objasni da se taj podatak unosi ručno kroz odgovarajuću stranicu i vrati praznu listu actions.",
    "Ne traži, ne ponavljaj i ne obrađuj brojeve bankovnih računa, plate, kontakt podatke, ugovore, dokumente ili zdravstvene detalje.",
    "Relative dates use the current Europe/Belgrade date provided below. Ako je datum dvosmislen, pitaj za precizan datum.",
    `Današnji datum u Europe/Belgrade: ${belgradeToday()}.`,
    `Postojeći sektori: ${JSON.stringify(departments)}.`,
    `Postojeće smene i šifre: ${JSON.stringify(shifts)}.`,
    "Ovaj kontekst ne sadrži zaposlene, njihove profile, rasporede, plate ili privatne podatke.",
  ].join("\n");

  try {
    const completion = await openai.chat.completions.create({
      model: "gpt-5.6-terra",
      max_completion_tokens: 8192,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: systemPrompt },
        ...messages.map((message) => ({ role: message.role, content: message.content })),
      ],
    });

    const content = completion.choices[0]?.message?.content;
    if (!content) throw new Error("Empty assistant response");
    const result = PlanHrAssistantResponse.parse(JSON.parse(content));
    res.setHeader("Cache-Control", "no-store, private");
    res.json(result);
  } catch (error) {
    req.log.warn({ errorName: error instanceof Error ? error.name : "unknown" }, "HR assistant request failed");
    throw new HrError(503, "AI pomoćnik trenutno nije dostupan. Pokušajte ponovo kasnije.");
  }
});

export default router;
