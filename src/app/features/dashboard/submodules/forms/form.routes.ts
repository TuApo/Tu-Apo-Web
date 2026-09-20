import { Routes } from '@angular/router';
import { FormOccupationalHealthAndSafetyTest } from './pages/form-occupational-health-and-safety-test/form-occupational-health-and-safety-test';
import { FormPreRegistrationVacancies } from './pages/form-pre-registration-vacancies/form-pre-registration-vacancies';
import { FormReadingAndWritingTest } from './pages/form-reading-and-writing-test/form-reading-and-writing-test';
import { FormTransferRequest } from './pages/form-transfer-request/form-transfer-request';
import { FormVacancies } from './pages/form-vacancies/form-vacancies';
import { FormVacanciesV2 } from './pages/form-vacancies-v2/form-vacancies-v2';
import { FormsTestContratation } from './pages/forms-test-contratation/forms-test-contratation';
import { Firma } from './pages/firma/firma';
import { Foto } from './pages/foto/foto';
import { EscanerCedula } from './pages/escaner-cedula/escaner-cedula';

export const routes: Routes = [
  { path: 'formulario-seguridad-salud-trabajo', component: FormOccupationalHealthAndSafetyTest },
  { path: 'formulario-seguridad-salud-trabajo/:empresa', component: FormOccupationalHealthAndSafetyTest },
  { path: 'formulario-pre-registro-vacantes', component: FormPreRegistrationVacancies },
  { path: 'formulario-lectura-escritura', component: FormReadingAndWritingTest },
  // Con la temporal en la ruta (apoyo-laboral | tu-alianza): define logo y código.
  { path: 'formulario-lectura-escritura/:empresa', component: FormReadingAndWritingTest },
  { path: 'formulario-solicitud-traslado', component: FormTransferRequest },
  { path: 'formulario-vacantes', component: FormVacancies },
  // Versión nueva del mismo formulario, publicada EN PARALELO mientras se revisa. Cuando
  // se apruebe, 'formulario-vacantes' pasa a apuntar a FormVacanciesV2 y esta ruta queda
  // como alias. Mientras tanto la de siempre sigue recibiendo candidatos.
  { path: 'formulario-vacantes-v2', component: FormVacanciesV2 },
  // Enlace ÚNICO para las dos temporales: encabezado con los dos logos y la oficina
  // elegida por el candidato. No lleva ?empresa= ni ?oficina=, para poder repartir el
  // mismo link a todas las oficinas.
  { path: 'formulario-vacantes-general', component: FormVacanciesV2, data: { general: true } },
  // Portal del candidato: la misma máquina de preguntas, pero cerrada tras el código al
  // correo y orientada a MANTENER los datos, no a postularse.
  { path: 'mis-datos', component: FormVacanciesV2, data: { portal: true } },
  { path: 'formulario-contratation', component: FormsTestContratation },
  { path: 'firma', component: Firma },
  { path: 'firma/:empresa', component: Firma },
  { path: 'foto', component: Foto },
  { path: 'foto/:empresa', component: Foto },
  { path: 'escaner-cedula', component: EscanerCedula }
];
