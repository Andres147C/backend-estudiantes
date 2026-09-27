import { Entity, PrimaryGeneratedColumn, Column, ManyToOne, JoinColumn } from 'typeorm';
import { Permiso } from './permiso.entity';

/** Permiso delegado a un usuario (además de los de su rol y carrera). */
@Entity('usuario_permisos')
export class UsuarioPermiso {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ name: 'usuario_id' })
  usuarioId: number;

  @ManyToOne(() => Permiso, { eager: true, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'permiso_id' })
  permiso: Permiso;

  /** Admin o docente que lo otorgó. */
  @Column({ name: 'otorgado_por', type: 'int', nullable: true })
  otorgadoPor: number | null;

  @Column({ name: 'otorgado_at', type: 'timestamp', default: () => 'now()' })
  otorgadoAt: Date;
}
