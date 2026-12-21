package in.whiteboard.entity;

import jakarta.persistence.*;

@Entity
@Table(name="checkpoints")
public class Checkpoint {
    @Id @Column(length=36) public String id;
    @Column(name="board_id", length=36, nullable=false) public String boardId;
    @Column(name="saved_at", nullable=false) public long stamp;
    @Lob @Column(columnDefinition="LONGTEXT", nullable=false) public String drawing;
    @Column(name="item_count", nullable=false) public int items;
}
