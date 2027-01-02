package com.courtbooking.notification.internal;

import java.util.Optional;

record RenderedEmail(String subject, String html, String text, Optional<MailAttachment> attachment) {
}
