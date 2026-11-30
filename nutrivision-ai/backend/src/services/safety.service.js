const prisma = require('../config/prisma');

// ------------------------------------------------------------------
// Reglas de seguridad nutricional.
//
// Piso calórico: la ingesta "no debería bajar de 1.200 kcal por día en
// mujeres ni de 1.500 en hombres, salvo bajo la supervisión de un
// profesional de la salud" (Harvard Health Publishing, "Calorie counting
// made easy", revisado el 3/4/2024). Por eso:
//  - el cálculo automático de metas nunca queda por debajo del piso;
//  - el paciente no puede cargarse a mano una meta menor;
//  - el nutricionista (profesional) sí puede, porque supervisa al paciente.
//
// Derivación profesional: si la situación sugiere un riesgo, la app no da
// consejos por su cuenta y recomienda consultar con un nutricionista.
// ------------------------------------------------------------------

const CALORIE_FLOOR = { FEMALE: 1200, MALE: 1500 };
const DEFAULT_FLOOR = 1200;
const LOW_BMI = 18.5; // bajo peso (clasificación de la OMS)

// Ingesta muy baja: 3 días seguidos (sin contar hoy), con al menos 2 comidas
// registradas cada día, y un total menor al 60 % del piso calórico.
const LOW_INTAKE_DAYS = 3;
const LOW_INTAKE_MIN_MEALS = 2;
const LOW_INTAKE_RATIO = 0.6;

const DAY_MS = 24 * 60 * 60 * 1000;

function calorieFloor(sex) {
  return CALORIE_FLOOR[sex] || DEFAULT_FLOOR;
}

function bmiOf(user) {
  if (!user?.weightKg || !user?.heightCm) return null;
  const m = user.heightCm / 100;
  return Math.round((user.weightKg / (m * m)) * 10) / 10;
}

/** Error de validación (422) si el PACIENTE intenta cargarse una meta debajo del piso. */
function checkPatientCalorieGoal(user, dailyCalorieGoal) {
  if (dailyCalorieGoal === undefined || dailyCalorieGoal === null) return null;
  const floor = calorieFloor(user.sex);
  // Si su nutricionista ya le había puesto una meta menor, el paciente puede
  // guardar el resto de su perfil sin que se le rechace ese mismo valor.
  if (Number(dailyCalorieGoal) >= floor || Number(dailyCalorieGoal) === user.dailyCalorieGoal) return null;
  return {
    error: `La meta diaria no puede ser menor a ${floor.toLocaleString('es-AR')} kcal, el mínimo recomendado `
      + `${user.sex === 'MALE' ? 'para hombres' : 'para mujeres'}. Si necesitás una meta más baja, tiene que indicártela un nutricionista.`,
    calorieFloor: floor,
  };
}

/**
 * Aviso de derivación profesional para la pantalla de Inicio (o null).
 * - LOW_BMI_WEIGHT_LOSS: objetivo de bajar de peso con IMC menor a 18,5.
 * - LOW_INTAKE: varios días seguidos registrando muy pocas calorías.
 */
async function safetyNotice(user) {
  const bmi = bmiOf(user);
  if (user.goal === 'LOSE_WEIGHT' && bmi !== null && bmi < LOW_BMI) {
    return {
      code: 'LOW_BMI_WEIGHT_LOSS',
      title: 'Te recomendamos hablar con un nutricionista',
      text: `Tu índice de masa corporal (${String(bmi).replace('.', ',')}) está por debajo del rango saludable. `
        + 'Bajar de peso en esta situación puede no ser conveniente: consultalo con un profesional antes de seguir con este objetivo.',
    };
  }

  const floor = calorieFloor(user.sex);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const from = new Date(today.getTime() - LOW_INTAKE_DAYS * DAY_MS);
  const meals = await prisma.meal.findMany({
    where: { userId: user.id, loggedAt: { gte: from, lt: today } },
    select: { loggedAt: true, totalCalories: true },
  });
  const days = new Map();
  for (const m of meals) {
    const d = new Date(m.loggedAt);
    d.setHours(0, 0, 0, 0);
    const key = d.getTime();
    const cur = days.get(key) || { count: 0, kcal: 0 };
    days.set(key, { count: cur.count + 1, kcal: cur.kcal + (Number(m.totalCalories) || 0) });
  }
  const lowDays = [...days.values()].filter((d) => d.count >= LOW_INTAKE_MIN_MEALS && d.kcal < floor * LOW_INTAKE_RATIO);
  if (lowDays.length >= LOW_INTAKE_DAYS) {
    return {
      code: 'LOW_INTAKE',
      title: 'Estás comiendo muy poco',
      text: `En los últimos ${LOW_INTAKE_DAYS} días registraste bastante menos de ${floor.toLocaleString('es-AR')} kcal por día, `
        + 'el mínimo recomendado. Comer tan poco puede afectar tu salud: te recomendamos consultarlo con un nutricionista.',
    };
  }
  return null;
}

module.exports = {
  CALORIE_FLOOR, LOW_BMI, calorieFloor, bmiOf, checkPatientCalorieGoal, safetyNotice,
};
