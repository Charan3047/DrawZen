package in.whiteboard.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Lob;
import jakarta.persistence.Table;
import jakarta.persistence.Version;
import java.util.UUID;

@Entity
@Table(name = "boards")
public class Board {
    @Id
    @Column(length = 36)
    private String id;

    @Column(nullable = false, length = 120)
    private String title;

    @Column(nullable = false, length = 7)
    private String background;

    @Lob
    @Column(nullable = false, columnDefinition = "LONGTEXT")
    private String drawing;

    // Use the existing revision column for optimistic concurrency control.
    @Version
    @Column(nullable = false)
    private Long revision;

    @Column(name = "updated_at", nullable = false)
    private long updatedAt;

    protected Board() {
    }

    public Board(String title) {
        this(title, "#ffffff");
    }

    public Board(String title, String background) {
        this.id = UUID.randomUUID().toString();
        this.title = title;
        this.background = background;
        this.drawing = "[]";
        this.updatedAt = System.currentTimeMillis();
    }

    public void replaceDrawing(String drawing, String background) {
        this.drawing = drawing;
        this.background = background;
        // Even an identical accepted save must dirty the row and advance @Version.
        touch();
    }

    public void touch() {
        updatedAt = Math.max(updatedAt + 1, System.currentTimeMillis());
    }

    public String getId() {
        return id;
    }

    public String getTitle() {
        return title;
    }

    public String getBackground() {
        return background;
    }

    public String getDrawing() {
        return drawing;
    }

    public Long getRevision() {
        return revision;
    }

    public long getUpdatedAt() {
        return updatedAt;
    }
}
