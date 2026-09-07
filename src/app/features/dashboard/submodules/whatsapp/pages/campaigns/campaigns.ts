import { Component, ChangeDetectionStrategy, OnInit, inject, signal, computed } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { WhatsappS, Campana, EstadoCola, CrearCampana } from '../../services/whatsapp-s';
import { explicarError, claseEstadoCampana } from '../../services/ui';

/**
 * Lista de campañas y alta de una nueva.
 *
 * Arriba va siempre el estado de la cola. No es decoración: la pregunta que se
 * hace todo el mundo es "¿por qué no está saliendo nada?" y las respuestas
 * posibles son pocas —entrega apagada, fuera de ventana, sin líneas aptas—. Verlas
 * antes de crear la campaña evita el rato de creerla rota.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-wa-campaigns',
  imports: [CommonModule, FormsModule, MatIconModule, RouterLink],
  templateUrl: './campaigns.html',
  styleUrls: ['../../styles/whatsapp-common.css', './campaigns.css']
})
export class Campaigns implements OnInit {
  private api = inject(WhatsappS);
  private router = inject(Router);

  readonly campanas = signal<Campana[]>([]);
  readonly cola = signal<EstadoCola | null>(null);
  readonly cargando = signal(true);
  readonly error = signal<string | null>(null);
  readonly guardando = signal(false);

  readonly mostrarFormulario = signal(false);
  nueva: CrearCampana = this.enBlanco();

  /**
   * Ejemplo del mensaje. Vive aquí y no en la plantilla porque un literal con
   * llaves dobles dentro del HTML lo intenta parsear Angular como interpolación.
   */
  readonly ejemploMensaje =
    'Hola {{nombre}}, tu cita de contratación es el lunes 8 a las 8:00 a.m. en la sede Norte.';

  /** Variables que el redactor puede usar. Salen de contratación, no se inventan. */
  readonly variables = [
    'nombre', 'nombre_completo', 'documento', 'finca',
    'empresa_usuaria', 'cargo', 'ciudad_labor', 'oficina',
    'codigo_contrato', 'fecha_ingreso'
  ];

  /** Lo que se puede tocar primero: borradores y en curso arriba. */
  readonly ordenadas = computed(() => {
    const peso: Record<string, number> = {
      EN_CURSO: 0, PAUSADA: 1, PROGRAMADA: 2, BORRADOR: 3, FINALIZADA: 4, CANCELADA: 5
    };
    return [...this.campanas()].sort((a, b) =>
      (peso[a.estado] ?? 9) - (peso[b.estado] ?? 9) ||
      b.created_at.localeCompare(a.created_at));
  });

  /**
   * Motivo por el que la cola no entregaría nada ahora mismo, o null.
   * El orden importa: se muestra la causa que hay que resolver primero.
   */
  readonly frenoDeCola = computed<string | null>(() => {
    const c = this.cola();
    if (!c) return null;
    if (!c.entrega_habilitada) {
      return 'La entrega está apagada. Todo lo demás funciona, pero no sale ningún '
           + 'mensaje real hasta que se encienda en el servidor.';
    }
    if (!c.en_ventana_horaria) {
      return 'Estamos fuera de la ventana de envío (07:00–20:00). Lo planificado espera '
           + 'a mañana; no se pierde.';
    }
    if (c.lineas_aptas === 0) {
      return 'No hay ninguna línea de la granja disponible. Revisa el estado de la flota.';
    }
    return null;
  });

  async ngOnInit(): Promise<void> { await this.cargar(); }

  async cargar(): Promise<void> {
    this.cargando.set(true);
    this.error.set(null);
    try {
      const [campanas, cola] = await Promise.all([this.api.campanas(), this.api.estadoCola()]);
      this.campanas.set(campanas);
      this.cola.set(cola);
    } catch (err) {
      this.error.set(explicarError(err));
    } finally {
      this.cargando.set(false);
    }
  }

  abrirFormulario(): void {
    this.nueva = this.enBlanco();
    this.mostrarFormulario.set(true);
  }

  async crear(): Promise<void> {
    if (!this.nueva.nombre?.trim() || !this.nueva.cuerpo?.trim() || !this.nueva.empresa?.trim()) {
      this.error.set('Nombre, empresa y mensaje son obligatorios.');
      return;
    }
    this.guardando.set(true);
    this.error.set(null);
    try {
      const creada = await this.api.crearCampana(this.nueva);
      this.mostrarFormulario.set(false);
      // Se entra directo al detalle: una campaña recién creada no tiene
      // destinatarios todavía y el siguiente paso obligatorio está allí.
      this.router.navigate(['/dashboard/whatsapp/campanas', creada.id]);
    } catch (err) {
      this.error.set(explicarError(err));
    } finally {
      this.guardando.set(false);
    }
  }

  abrir(c: Campana): void {
    this.router.navigate(['/dashboard/whatsapp/campanas', c.id]);
  }

  async duplicar(c: Campana, evento: Event): Promise<void> {
    evento.stopPropagation();
    try {
      const copia = await this.api.duplicar(c.id);
      this.router.navigate(['/dashboard/whatsapp/campanas', copia.id]);
    } catch (err) {
      this.error.set(explicarError(err));
    }
  }

  clase(c: Campana): string { return claseEstadoCampana(c.estado); }

  /** Igual que arriba: las llaves se arman en TS para no confundir al parser. */
  conLlaves(v: string): string { return `{{${v}}}`; }

  private enBlanco(): CrearCampana {
    return {
      nombre: '', cuerpo: '', empresa: '',
      texto_baja: 'Si no quieres recibir estos avisos, responde BAJA y no te volvemos a escribir.',
      vence_horas: 12, afinidad_linea: true
    };
  }
}
