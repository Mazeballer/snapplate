/**
 * The real data source: reads and writes the signed-in user's rows through the browser
 * Supabase client. Row-level security in the database limits every query to that user.
 */
import { createClient } from "@/lib/supabase/client";
import type { LogDate } from "@/lib/time";
import type {
  DailyActivity,
  DailyTotal,
  Exercise,
  HealthFactor,
  Meal,
  MealItem,
  Profile,
  SavedMeal,
  WeightLog,
} from "@/lib/types";
import type { DataSource } from "./source";

// Rows come back with snake_case column names. These small shapes name only what is used.
interface MealItemRow {
  id: string;
  name: string;
  quantity: number;
  unit: string | null;
  calories: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  position: number;
}

interface MealRow {
  id: string;
  logged_at: string;
  log_date: string;
  meal_type: Meal["mealType"];
  name: string;
  calories: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  fiber_g: number | null;
  sugar_g: number | null;
  sodium_mg: number | null;
  servings: number;
  health_score: number | null;
  health_factors: HealthFactor[] | null;
  emoji: string | null;
  image_path: string | null;
  source: Meal["source"];
  meal_items: MealItemRow[] | null;
}

interface SavedMealRow {
  id: string;
  name: string;
  payload: Omit<SavedMeal, "id" | "createdAt" | "name">;
  created_at: string;
}

interface ExerciseRow {
  id: string;
  logged_at: string;
  log_date: string;
  name: string;
  duration_min: number | null;
  intensity: Exercise["intensity"];
  calories: number;
  source: Exercise["source"];
}

interface ProfileRow {
  display_name: string | null;
  sex: Profile["sex"];
  date_of_birth: string | null;
  height_cm: number | null;
  weight_kg: number | null;
  units: Profile["units"];
  activity_level: Profile["activityLevel"];
  goal: Profile["goal"];
  goal_weight_kg: number | null;
  pace_kg_per_week: number | null;
  diet_plan: Profile["dietPlan"];
  dietary_preference: string | null;
  restrictions: string[] | null;
  calorie_override: boolean;
  rollover_calories: boolean;
  calorie_target: number | null;
  protein_g: number | null;
  carbs_g: number | null;
  fat_g: number | null;
  fiber_g: number | null;
  sugar_g: number | null;
  sodium_mg: number | null;
  step_goal: number;
  add_burned_calories: boolean;
  onboarded_at: string | null;
}

const SIGNED_URL_SECONDS = 3600;
const signedUrlCache = new Map<string, { url: string; expires: number }>();

function fail(action: string, error: { message: string } | null): never {
  throw new Error(`${action}: ${error?.message ?? "unknown error"}`);
}

function toItem(row: MealItemRow): MealItem {
  return {
    id: row.id,
    name: row.name,
    quantity: row.quantity,
    unit: row.unit,
    calories: row.calories,
    proteinG: row.protein_g,
    carbsG: row.carbs_g,
    fatG: row.fat_g,
  };
}

function toMeal(row: MealRow, imageUrls: Map<string, string>): Meal {
  return {
    id: row.id,
    loggedAt: row.logged_at,
    logDate: row.log_date,
    mealType: row.meal_type,
    name: row.name,
    emoji: row.emoji,
    imageUrl: row.image_path ? (imageUrls.get(row.image_path) ?? null) : null,
    calories: row.calories,
    proteinG: row.protein_g,
    carbsG: row.carbs_g,
    fatG: row.fat_g,
    fiberG: row.fiber_g,
    sugarG: row.sugar_g,
    sodiumMg: row.sodium_mg,
    servings: row.servings,
    healthScore: row.health_score,
    factors: row.health_factors ?? [],
    source: row.source,
    items: [...(row.meal_items ?? [])].sort((a, b) => a.position - b.position).map(toItem),
  };
}

function toProfile(row: ProfileRow): Profile {
  return {
    displayName: row.display_name,
    sex: row.sex,
    dateOfBirth: row.date_of_birth,
    heightCm: row.height_cm,
    weightKg: row.weight_kg,
    units: row.units,
    activityLevel: row.activity_level,
    goal: row.goal,
    goalWeightKg: row.goal_weight_kg,
    paceKgPerWeek: row.pace_kg_per_week,
    dietPlan: row.diet_plan,
    dietaryPreference: row.dietary_preference,
    restrictions: row.restrictions ?? [],
    calorieOverride: row.calorie_override,
    rolloverCalories: row.rollover_calories,
    // Until onboarding sets real targets, fall back to sensible defaults.
    calorieTarget: row.calorie_target ?? 2000,
    proteinG: row.protein_g ?? 150,
    carbsG: row.carbs_g ?? 200,
    fatG: row.fat_g ?? 67,
    fiberG: row.fiber_g ?? 28,
    sugarG: row.sugar_g ?? 50,
    sodiumMg: row.sodium_mg ?? 2300,
    stepGoal: row.step_goal,
    addBurnedCalories: row.add_burned_calories,
    onboarded: row.onboarded_at !== null,
  };
}

export const supabaseDataSource: DataSource = {
  async getProfile() {
    const { data, error } = await createClient().from("profiles").select("*").maybeSingle();
    if (error) fail("Could not load your profile", error);
    return data ? toProfile(data as ProfileRow) : null;
  },

  async getDailyTotals(from: LogDate, to: LogDate) {
    const { data, error } = await createClient()
      .from("meals")
      .select("log_date, calories")
      .gte("log_date", from)
      .lte("log_date", to);
    if (error) fail("Could not load your meals", error);
    const days = new Map<string, DailyTotal>();
    for (const row of data ?? []) {
      const logDate = row.log_date as string;
      const day = days.get(logDate) ?? { logDate, calories: 0, meals: 0 };
      day.calories += Number(row.calories);
      day.meals += 1;
      days.set(logDate, day);
    }
    return [...days.values()];
  },

  async getMeals(from: LogDate, to: LogDate, withItems = true) {
    const { data, error } = await createClient()
      .from("meals")
      .select(withItems ? "*, meal_items(*)" : "*")
      .gte("log_date", from)
      .lte("log_date", to)
      .order("logged_at", { ascending: true });
    if (error) fail("Could not load your meals", error);
    const rows = (data ?? []) as unknown as MealRow[];

    // Photos live in a private bucket, so each gets a short-lived link. Links are reused until
    // shortly before they expire: it saves a request per refresh and lets the browser keep the
    // photos in its cache instead of downloading them again under a new URL every time.
    const imageUrls = new Map<string, string>();
    const now = Date.now();
    const missing: string[] = [];
    for (const path of new Set(rows.map((r) => r.image_path).filter((p): p is string => p !== null))) {
      const cached = signedUrlCache.get(path);
      if (cached && cached.expires > now) imageUrls.set(path, cached.url);
      else missing.push(path);
    }
    if (missing.length > 0) {
      const { data: signed } = await createClient().storage.from("meal-photos").createSignedUrls(missing, SIGNED_URL_SECONDS);
      for (const entry of signed ?? []) {
        if (entry.path && entry.signedUrl) {
          imageUrls.set(entry.path, entry.signedUrl);
          signedUrlCache.set(entry.path, { url: entry.signedUrl, expires: now + (SIGNED_URL_SECONDS - 600) * 1000 });
        }
      }
    }
    return rows.map((r) => toMeal(r, imageUrls));
  },

  async getWeightLogs() {
    const { data, error } = await createClient()
      .from("weight_logs")
      .select("log_date, weight_kg")
      .order("log_date", { ascending: true });
    if (error) fail("Could not load your weight history", error);
    return (data ?? []).map(
      (r): WeightLog => ({ logDate: r.log_date as string, weightKg: Number(r.weight_kg) }),
    );
  },

  async getWater(from: LogDate, to: LogDate) {
    const { data, error } = await createClient()
      .from("water_logs")
      .select("log_date, amount_ml")
      .gte("log_date", from)
      .lte("log_date", to);
    if (error) fail("Could not load your water log", error);
    const totals: Record<LogDate, number> = {};
    for (const r of data ?? []) {
      const date = r.log_date as string;
      totals[date] = (totals[date] ?? 0) + Number(r.amount_ml);
    }
    return totals;
  },

  async getActivity(from: LogDate, to: LogDate) {
    const { data, error } = await createClient()
      .from("daily_activity")
      .select("log_date, steps, active_kcal")
      .gte("log_date", from)
      .lte("log_date", to);
    if (error) fail("Could not load your activity", error);
    return (data ?? []).map(
      (r): DailyActivity => ({
        logDate: r.log_date as string,
        steps: Number(r.steps),
        activeKcal: Number(r.active_kcal),
      }),
    );
  },

  async saveProfile({ profile: p, weightLog, markOnboarded }) {
    const supabase = createClient();
    let displayName = p.displayName;
    if (!displayName && markOnboarded) {
      // Setup has no name question, so start from the email's first name; it can be changed in Settings.
      const { data } = await supabase.auth.getSession();
      const word = data.session?.user.email?.split("@")[0]?.split(/[._+\-\d]+/)[0] ?? "";
      displayName = word ? word.charAt(0).toUpperCase() + word.slice(1).toLowerCase() : null;
    }
    // user_id is filled in by the database from the signed-in session.
    const { error } = await supabase.from("profiles").upsert(
      {
        display_name: displayName,
        sex: p.sex,
        date_of_birth: p.dateOfBirth,
        height_cm: p.heightCm,
        weight_kg: p.weightKg,
        units: p.units,
        activity_level: p.activityLevel,
        goal: p.goal,
        goal_weight_kg: p.goalWeightKg,
        pace_kg_per_week: p.paceKgPerWeek,
        diet_plan: p.dietPlan,
        dietary_preference: p.dietaryPreference,
        restrictions: p.restrictions,
        calorie_target: p.calorieTarget,
        protein_g: p.proteinG,
        carbs_g: p.carbsG,
        fat_g: p.fatG,
        fiber_g: p.fiberG,
        sugar_g: p.sugarG,
        sodium_mg: p.sodiumMg,
        calorie_override: p.calorieOverride,
        step_goal: p.stepGoal,
        add_burned_calories: p.addBurnedCalories,
        rollover_calories: p.rolloverCalories,
        ...(markOnboarded ? { onboarded_at: new Date().toISOString() } : {}),
      },
      { onConflict: "user_id" },
    );
    if (error) fail("Could not save your profile", error);

    if (weightLog) {
      const { error: weightError } = await supabase
        .from("weight_logs")
        .upsert(
          { log_date: weightLog.logDate, weight_kg: weightLog.weightKg },
          { onConflict: "user_id,log_date" },
        );
      if (weightError) fail("Could not save your weight", weightError);
    }
  },

  async getSavedMeals() {
    const { data, error } = await createClient()
      .from("saved_meals")
      .select("id, name, payload, created_at")
      .order("created_at", { ascending: false });
    if (error) fail("Could not load your saved meals", error);
    return ((data ?? []) as SavedMealRow[]).map(
      (r): SavedMeal => ({ ...r.payload, id: r.id, name: r.name, createdAt: r.created_at }),
    );
  },

  async getExercise(from: LogDate, to: LogDate) {
    const { data, error } = await createClient()
      .from("exercise_logs")
      .select("*")
      .gte("log_date", from)
      .lte("log_date", to)
      .order("logged_at", { ascending: true });
    if (error) fail("Could not load your workouts", error);
    return ((data ?? []) as ExerciseRow[]).map(
      (r): Exercise => ({
        id: r.id,
        loggedAt: r.logged_at,
        logDate: r.log_date,
        name: r.name,
        durationMin: r.duration_min,
        intensity: r.intensity,
        calories: r.calories,
        source: r.source,
      }),
    );
  },

  async addMeal(m) {
    const supabase = createClient();
    const { data, error } = await supabase
      .from("meals")
      .insert({
        logged_at: m.loggedAt,
        meal_type: m.mealType,
        name: m.name,
        emoji: m.emoji,
        image_path: m.imagePath,
        calories: m.calories,
        protein_g: m.proteinG,
        carbs_g: m.carbsG,
        fat_g: m.fatG,
        fiber_g: m.fiberG,
        sugar_g: m.sugarG,
        sodium_mg: m.sodiumMg,
        servings: m.servings,
        health_score: m.healthScore,
        health_factors: m.factors,
        source: m.source,
        ai_trace_id: m.aiTraceId,
      })
      .select("id")
      .single();
    if (error || !data) fail("Could not save the meal", error);

    if (m.items.length > 0) {
      const { error: itemsError } = await supabase.from("meal_items").insert(
        m.items.map((item, position) => ({
          meal_id: data.id,
          position,
          name: item.name,
          quantity: item.quantity,
          unit: item.unit,
          calories: item.calories,
          protein_g: item.proteinG,
          carbs_g: item.carbsG,
          fat_g: item.fatG,
        })),
      );
      if (itemsError) {
        // Don't leave a meal behind without its ingredients.
        await supabase.from("meals").delete().eq("id", data.id);
        fail("Could not save the meal's ingredients", itemsError);
      }
    }
  },

  async saveFavourite(input) {
    const { name, ...payload } = input;
    const { error } = await createClient().from("saved_meals").insert({ name, payload });
    if (error) fail("Could not save the favourite", error);
  },

  async deleteSavedMeal(id: string) {
    const { error } = await createClient().from("saved_meals").delete().eq("id", id);
    if (error) fail("Could not remove the favourite", error);
  },

  async addExercise(input) {
    const { error } = await createClient().from("exercise_logs").insert({
      logged_at: input.loggedAt,
      name: input.name,
      duration_min: input.durationMin,
      intensity: input.intensity,
      calories: input.calories,
      source: input.source,
    });
    if (error) fail("Could not save the workout", error);
  },

  async deleteExercise(id: string) {
    const { error } = await createClient().from("exercise_logs").delete().eq("id", id);
    if (error) fail("Could not delete the workout", error);
  },

  async uploadMealPhoto(photo: Blob) {
    const supabase = createClient();
    const { data } = await supabase.auth.getSession();
    const userId = data.session?.user.id;
    if (!userId) throw new Error("Please sign in again.");
    // Photos are filed under the signed-in user's id; storage rules only allow that folder.
    const path = `${userId}/${crypto.randomUUID()}.jpg`;
    const { error } = await supabase.storage.from("meal-photos").upload(path, photo, { contentType: "image/jpeg" });
    if (error) fail("Could not upload the photo", error);
    return path;
  },

  async addWater(amountMl: number) {
    // log_date is filled in by the database from logged_at, in Malaysia time.
    const { error } = await createClient()
      .from("water_logs")
      .insert({ amount_ml: amountMl, logged_at: new Date().toISOString() });
    if (error) fail("Could not log water", error);
  },

  async updateMeal(id, m) {
    const supabase = createClient();
    const { error } = await supabase
      .from("meals")
      .update({
        meal_type: m.mealType,
        name: m.name,
        emoji: m.emoji,
        calories: m.calories,
        protein_g: m.proteinG,
        carbs_g: m.carbsG,
        fat_g: m.fatG,
        fiber_g: m.fiberG,
        sugar_g: m.sugarG,
        sodium_mg: m.sodiumMg,
        servings: m.servings,
        health_score: m.healthScore,
        health_factors: m.factors,
        ai_trace_id: m.aiTraceId,
      })
      .eq("id", id);
    if (error) fail("Could not update the meal", error);

    // Swap the ingredients. Keep the old ones so they can be put back if the new ones fail.
    const { data: old } = await supabase.from("meal_items").select("*").eq("meal_id", id);
    await supabase.from("meal_items").delete().eq("meal_id", id);
    if (m.items.length > 0) {
      const { error: itemsError } = await supabase.from("meal_items").insert(
        m.items.map((item, position) => ({
          meal_id: id,
          position,
          name: item.name,
          quantity: item.quantity,
          unit: item.unit,
          calories: item.calories,
          protein_g: item.proteinG,
          carbs_g: item.carbsG,
          fat_g: item.fatG,
        })),
      );
      if (itemsError) {
        if (old && old.length > 0) await supabase.from("meal_items").insert(old);
        fail("Could not update the meal's ingredients", itemsError);
      }
    }
  },

  async deleteMeal(id: string) {
    const { error } = await createClient().from("meals").delete().eq("id", id);
    if (error) fail("Could not delete the meal", error);
  },

  async getHealthSync() {
    const { data, error } = await createClient()
      .from("health_sync_tokens")
      .select("created_at, last_used_at")
      .is("revoked_at", null)
      .order("created_at", { ascending: false })
      .limit(1);
    if (error) fail("Could not load your Apple Health status", error);
    const row = data?.[0];
    return {
      connected: Boolean(row),
      connectedAt: (row?.created_at as string | undefined) ?? null,
      lastSyncAt: (row?.last_used_at as string | undefined) ?? null,
    };
  },

  async createHealthToken() {
    const { data, error } = await createClient().rpc("create_health_sync_token");
    if (error || typeof data !== "string") fail("Could not make a key", error);
    return data;
  },

  async revokeHealthToken() {
    const { error } = await createClient().rpc("revoke_health_sync_tokens");
    if (error) fail("Could not reset the connection", error);
  },
};
