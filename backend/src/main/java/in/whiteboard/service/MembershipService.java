package in.whiteboard.service;

import in.whiteboard.entity.Member;
import in.whiteboard.entity.MemberId;
import in.whiteboard.repository.MemberRepository;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@Transactional(readOnly = true)
public class MembershipService {
    private final MemberRepository members;

    public MembershipService(MemberRepository members) {
        this.members = members;
    }

    public String requireMember(String boardId, String accountId) {
        return members.findById(new MemberId(boardId, accountId))
                .map(Member::getAccessLevel)
                .filter(role -> switch (role) {
                    case "owner", "editor", "viewer" -> true;
                    default -> false;
                }).orElseThrow(MembershipService::denied);
    }

    public void requireEditor(String boardId, String accountId) {
        if ("viewer".equals(requireMember(boardId, accountId))) throw denied();
    }

    public void requireOwner(String boardId, String accountId) {
        if (!"owner".equals(requireMember(boardId, accountId))) throw denied();
    }

    static AccessDeniedException denied() {
        return new AccessDeniedException("Board unavailable or insufficient permissions.");
    }
}
