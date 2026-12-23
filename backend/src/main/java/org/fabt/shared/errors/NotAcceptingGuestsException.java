package org.fabt.shared.errors;

/**
 * A hold or a screening request was asked for a shelter group that its staff
 * switched to "not accepting new guests" (OpenSpec chat-task-coverage, D7a).
 *
 * <p>Answered as 409 like any other conflict, with
 * {@link ErrorCodes#SHELTER_NOT_ACCEPTING_NEW_GUESTS} in the context so a
 * client can say why without reading the message. The DV hold rule is checked
 * before this one, so a hold request for a DV shelter never gets this answer.</p>
 */
public class NotAcceptingGuestsException extends IllegalStateException {

    public NotAcceptingGuestsException() {
        super("This shelter is not accepting new guests for this group right now. Try another shelter.");
    }

    public String errorCode() {
        return ErrorCodes.SHELTER_NOT_ACCEPTING_NEW_GUESTS;
    }
}
