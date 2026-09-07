import { Component, ChangeDetectionStrategy, OnInit, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { WhatsappS, Flota, EstadoCola, Baja, RespuestaHistorico } from '../../services/whatsapp-s';
import { explicarError, ETIQUETA_LINEA_NO_APTA } from '../../services/ui';

/**
 * Estado de la granja, bajas y pendientes de revisión.
 *
 * Es la pantalla a la que se viene cuando algo no sale, así que está ordenada por
 * la probabilidad de la causa: primero lo que frena la cola entera, después las
 * líneas una a una.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-wa-fleet',
  imports: [CommonModule, FormsModule, MatIconModule, RouterLink],
  templateUrl: './fleet.html',
  styleUrls: ['../../styles/whatsapp-common.css', './fleet.css']
})
export class Fleet implements OnInit {
  private api = inject(WhatsappS);

  readonly flota = signal<Flota | null>(null);
  readonly cola = signal<EstadoCola | null>(null);
  readonly bajas = signal<Baja[]>([]);
  readonly revision = signal<RespuestaHistorico[]>([]);
  readonly cargando = signal(true);
  readonly error = signal<string | null>(null);
  readonly guardandoBaja = signal(false);

  telefonoBaja = '';
  motivoBaja = '';

  async ngOnInit(): Promise<void> { await this.cargar(); }

  async cargar(): Promise<void> {
    this.cargando.set(true);
    this.error.set(null);
    try {
      const [flota, cola, bajas, revision] = await Promise.all([
        this.api.flota(), this.api.estadoCola(), this.api.bajas(), this.api.pendientesRevision()
      ]);
      this.flota.set(flota);
      this.cola.set(cola);
      this.bajas.set(bajas);
      this.revision.set(revision);
    } catch (err) {
      this.error.set(explicarError(err));
    } finally {
      this.cargando.set(false);
    }
  }

  async registrarBaja(): Promise<void> {
    if (!this.telefonoBaja.trim()) { this.error.set('Escribe el teléfono.'); return; }
    this.guardandoBaja.set(true);
    this.error.set(null);
    try {
      await this.api.crearBaja(this.telefonoBaja.trim(), this.motivoBaja.trim());
      this.telefonoBaja = '';
      this.motivoBaja = '';
      this.bajas.set(await this.api.bajas());
    } catch (err) {
      this.error.set(explicarError(err));
    } finally {
      this.guardandoBaja.set(false);
    }
  }

  motivoNoApta(m: string | null): string {
    return m ? (ETIQUETA_LINEA_NO_APTA[m] ?? m) : '';
  }
}
