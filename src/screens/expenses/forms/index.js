/* ------------------------------------------------------------------ */
/* Formulaires Dépenses — point d'entrée unique                        */
/*                                                                     */
/* Un fichier par boîte de dialogue, plus `fields.js` pour les champs  */
/* partagés. Le reste de l'application n'importe que ce barrel.        */
/* ------------------------------------------------------------------ */

export { openExpenseForm } from './expense.js'
export { openCategoryForm } from './category.js'
export { openInvestmentForm, openInvestmentAdjustForm } from './investment.js'
export { openRevenueForm } from './revenue.js'
export { openRevenueQuickForm } from './revenue-quick.js'
export { openRevenueDayForm } from './revenue-day.js'
