import { TableRepository } from '../../platform';
import { rooms } from '../workshop.schema';
import type { RoomRow } from '../workshop.tables';
import { Room } from './room';

// workshop.rooms ↔ Room
export class RoomRepository extends TableRepository<RoomRow, Room> {
  protected readonly table = rooms;
  protected readonly noun = '작업';

  protected toEntity(row: RoomRow): Room {
    return Room.restore(row);
  }
}
