<?php
/**
 * TripMozy cPanel MySQL Sync Bridge
 * ---------------------------------------------------------------------------
 * Upload this file to: public_html/api/tripmozy-sync.php on tripmozy.com
 * Endpoint URL:        https://tripmozy.com/api/tripmozy-sync.php
 *
 * Configure your cPanel MySQL credentials and a strong random SYNC_SECRET
 * below (the same secret must be set as CPANEL_SYNC_SECRET in Vercel).
 */

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store, no-cache, must-revalidate');

// === CONFIGURATION (EDIT THESE BEFORE UPLOADING) ===
$DB_HOST     = getenv('TM_MYSQL_HOST') ?: 'localhost';
$DB_NAME     = getenv('TM_MYSQL_NAME') ?: 'REPLACE_WITH_CPANEL_DB_NAME';
$DB_USER     = getenv('TM_MYSQL_USER') ?: 'REPLACE_WITH_CPANEL_DB_USER';
$DB_PASS     = getenv('TM_MYSQL_PASS') ?: 'REPLACE_WITH_CPANEL_DB_PASSWORD';
$SYNC_SECRET = getenv('TM_SYNC_SECRET') ?: 'REPLACE_WITH_STRONG_RANDOM_SECRET';
// ===================================================

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    http_response_code(405);
    echo json_encode(['ok' => false, 'error' => 'Method not allowed']);
    exit;
}

if ($SYNC_SECRET === '' || strpos($SYNC_SECRET, 'REPLACE_WITH_') === 0) {
    http_response_code(500);
    echo json_encode(['ok' => false, 'error' => 'Bridge secret not configured']);
    exit;
}

$rawBody   = file_get_contents('php://input');
$timestamp = $_SERVER['HTTP_X_TRIPMOZY_TIMESTAMP'] ?? '';
$signature = $_SERVER['HTTP_X_TRIPMOZY_SIGNATURE'] ?? '';

if (!$timestamp || !$signature || !ctype_digit((string)$timestamp)) {
    http_response_code(401);
    echo json_encode(['ok' => false, 'error' => 'Missing authentication headers']);
    exit;
}

if (abs(time() - (int)$timestamp) > 300) {
    http_response_code(401);
    echo json_encode(['ok' => false, 'error' => 'Expired sync timestamp']);
    exit;
}

$expectedSig = hash_hmac('sha256', $timestamp . '.' . $rawBody, $SYNC_SECRET);
if (!hash_equals($expectedSig, strtolower(trim($signature)))) {
    http_response_code(403);
    echo json_encode(['ok' => false, 'error' => 'Invalid HMAC signature']);
    exit;
}

$input = json_decode($rawBody, true);
if (!is_array($input) || empty($input['eventType'])) {
    http_response_code(400);
    echo json_encode(['ok' => false, 'error' => 'Invalid JSON payload']);
    exit;
}

try {
    $dsn = "mysql:host={$DB_HOST};dbname={$DB_NAME};charset=utf8mb4";
    $pdo = new PDO($dsn, $DB_USER, $DB_PASS, [
        PDO::ATTR_ERRMODE            => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        PDO::ATTR_EMULATE_PREPARES   => false,
    ]);
} catch (Throwable $e) {
    http_response_code(500);
    echo json_encode(['ok' => false, 'error' => 'Database connection failed']);
    exit;
}

function ensureSyncSchema(PDO $pdo): void {
    $pdo->exec("
        CREATE TABLE IF NOT EXISTS tm_sync_events (
            id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
            event_id VARCHAR(80) NOT NULL UNIQUE,
            event_type VARCHAR(64) NOT NULL,
            entity_id VARCHAR(80) DEFAULT NULL,
            payload_json LONGTEXT NOT NULL,
            received_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
            INDEX idx_event_type (event_type),
            INDEX idx_entity_id (entity_id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    ");

    $pdo->exec("
        CREATE TABLE IF NOT EXISTS tm_cab_rides (
            id VARCHAR(80) PRIMARY KEY,
            ride_reference VARCHAR(64) DEFAULT NULL,
            customer_name VARCHAR(160) DEFAULT NULL,
            customer_phone VARCHAR(40) DEFAULT NULL,
            pickup_address TEXT,
            destination_address TEXT,
            vehicle_type VARCHAR(64) DEFAULT NULL,
            estimated_fare_inr DECIMAL(10,2) DEFAULT 0,
            status VARCHAR(48) NOT NULL,
            assigned_driver_id VARCHAR(80) DEFAULT NULL,
            driver_name VARCHAR(160) DEFAULT NULL,
            driver_phone VARCHAR(40) DEFAULT NULL,
            updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
            INDEX idx_status (status),
            INDEX idx_driver (assigned_driver_id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    ");

    $pdo->exec("
        CREATE TABLE IF NOT EXISTS tm_tracking_sessions (
            ride_id VARCHAR(80) PRIMARY KEY,
            vendor_id VARCHAR(80) DEFAULT NULL,
            status VARCHAR(32) NOT NULL DEFAULT 'active',
            last_lat DECIMAL(10,7) DEFAULT NULL,
            last_lng DECIMAL(10,7) DEFAULT NULL,
            distance_remaining_km DECIMAL(8,2) DEFAULT NULL,
            eta_minutes INT DEFAULT NULL,
            updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    ");

    $pdo->exec("
        CREATE TABLE IF NOT EXISTS tm_safety_events (
            id VARCHAR(80) PRIMARY KEY,
            ride_id VARCHAR(80) DEFAULT NULL,
            actor_role VARCHAR(32) NOT NULL,
            event_type VARCHAR(32) NOT NULL,
            severity VARCHAR(24) NOT NULL,
            lat DECIMAL(10,7) DEFAULT NULL,
            lng DECIMAL(10,7) DEFAULT NULL,
            notes TEXT,
            status VARCHAR(32) NOT NULL DEFAULT 'open',
            created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
            INDEX idx_safety_status (status)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    ");

    $pdo->exec("
        CREATE TABLE IF NOT EXISTS tm_bookings (
            id VARCHAR(80) PRIMARY KEY,
            booking_reference VARCHAR(64) DEFAULT NULL,
            booking_type VARCHAR(32) NOT NULL DEFAULT 'tour',
            customer_name VARCHAR(160) DEFAULT NULL,
            customer_email VARCHAR(160) DEFAULT NULL,
            customer_phone VARCHAR(40) DEFAULT NULL,
            amount_inr DECIMAL(10,2) DEFAULT 0,
            status VARCHAR(48) NOT NULL,
            payload_json LONGTEXT,
            updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
            INDEX idx_booking_ref (booking_reference)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    ");

    $pdo->exec("
        CREATE TABLE IF NOT EXISTS tm_companion_reviews (
            id VARCHAR(80) PRIMARY KEY,
            booking_ref VARCHAR(64) NOT NULL,
            target_type VARCHAR(32) NOT NULL,
            rating TINYINT NOT NULL,
            comment TEXT,
            created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
            INDEX idx_rev_booking (booking_ref)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    ");
}

try {
    ensureSyncSchema($pdo);

    $eventType = (string)$input['eventType'];
    $entityId  = isset($input['entityId']) ? (string)$input['entityId'] : null;
    $eventId   = isset($input['eventId']) ? (string)$input['eventId'] : bin2hex(random_bytes(16));
    $p         = is_array($input['payload'] ?? null) ? $input['payload'] : [];

    if ($eventType === 'health_check') {
        echo json_encode([
            'ok' => true,
            'mysqlConnected' => true,
            'serverTime' => gmdate('c'),
        ]);
        exit;
    }

    $stmtEvt = $pdo->prepare("
        INSERT INTO tm_sync_events (event_id, event_type, entity_id, payload_json)
        VALUES (:event_id, :event_type, :entity_id, :payload_json)
        ON DUPLICATE KEY UPDATE payload_json = VALUES(payload_json)
    ");
    $stmtEvt->execute([
        ':event_id'     => $eventId,
        ':event_type'   => $eventType,
        ':entity_id'    => $entityId,
        ':payload_json' => json_encode($p, JSON_UNESCAPED_UNICODE),
    ]);

    if (in_array($eventType, ['cab_ride_created', 'cab_ride_accepted', 'cab_ride_transition', 'cab_ride_cancelled'], true) && !empty($p['id'])) {
        $stmtRide = $pdo->prepare("
            INSERT INTO tm_cab_rides (
                id, ride_reference, customer_name, customer_phone,
                pickup_address, destination_address, vehicle_type,
                estimated_fare_inr, status, assigned_driver_id,
                driver_name, driver_phone
            ) VALUES (
                :id, :ride_reference, :customer_name, :customer_phone,
                :pickup_address, :destination_address, :vehicle_type,
                :estimated_fare_inr, :status, :assigned_driver_id,
                :driver_name, :driver_phone
            )
            ON DUPLICATE KEY UPDATE
                status = VALUES(status),
                assigned_driver_id = COALESCE(VALUES(assigned_driver_id), assigned_driver_id),
                driver_name = COALESCE(VALUES(driver_name), driver_name),
                driver_phone = COALESCE(VALUES(driver_phone), driver_phone),
                estimated_fare_inr = VALUES(estimated_fare_inr)
        ");
        $stmtRide->execute([
            ':id'                  => (string)$p['id'],
            ':ride_reference'      => $p['rideReference'] ?? ($p['ride_reference'] ?? null),
            ':customer_name'       => $p['customerName'] ?? ($p['customer_name'] ?? null),
            ':customer_phone'      => $p['customerPhone'] ?? ($p['customer_phone'] ?? null),
            ':pickup_address'      => $p['pickupAddress'] ?? ($p['pickup_address'] ?? null),
            ':destination_address' => $p['destinationAddress'] ?? ($p['destination_address'] ?? null),
            ':vehicle_type'        => $p['vehicleType'] ?? ($p['vehicle_type'] ?? null),
            ':estimated_fare_inr'  => (float)($p['estimatedFareINR'] ?? ($p['estimated_fare_inr'] ?? 0)),
            ':status'              => (string)($p['status'] ?? 'unknown'),
            ':assigned_driver_id'  => $p['assignedDriverId'] ?? ($p['assigned_driver_id'] ?? null),
            ':driver_name'         => $p['driverName'] ?? ($p['driver_name'] ?? null),
            ':driver_phone'        => $p['driverPhone'] ?? ($p['driver_phone'] ?? null),
        ]);
    } elseif ($eventType === 'tracking_location_updated' && !empty($p['rideId'])) {
        $stmtTrk = $pdo->prepare("
            INSERT INTO tm_tracking_sessions (
                ride_id, vendor_id, status, last_lat, last_lng, distance_remaining_km, eta_minutes
            ) VALUES (
                :ride_id, :vendor_id, :status, :last_lat, :last_lng, :distance_remaining_km, :eta_minutes
            )
            ON DUPLICATE KEY UPDATE
                vendor_id = COALESCE(VALUES(vendor_id), vendor_id),
                status = VALUES(status),
                last_lat = VALUES(last_lat),
                last_lng = VALUES(last_lng),
                distance_remaining_km = VALUES(distance_remaining_km),
                eta_minutes = VALUES(eta_minutes)
        ");
        $stmtTrk->execute([
            ':ride_id'               => (string)$p['rideId'],
            ':vendor_id'             => $p['vendorId'] ?? null,
            ':status'                => (string)($p['status'] ?? 'active'),
            ':last_lat'              => isset($p['lat']) ? (float)$p['lat'] : null,
            ':last_lng'              => isset($p['lng']) ? (float)$p['lng'] : null,
            ':distance_remaining_km' => isset($p['distanceRemainingKm']) ? (float)$p['distanceRemainingKm'] : null,
            ':eta_minutes'           => isset($p['etaMinutes']) ? (int)$p['etaMinutes'] : null,
        ]);
    } elseif (in_array($eventType, ['safety_sos_triggered', 'safety_sos_resolved'], true) && !empty($p['id'])) {
        $stmtSos = $pdo->prepare("
            INSERT INTO tm_safety_events (
                id, ride_id, actor_role, event_type, severity, lat, lng, notes, status
            ) VALUES (
                :id, :ride_id, :actor_role, :event_type, :severity, :lat, :lng, :notes, :status
            )
            ON DUPLICATE KEY UPDATE
                status = VALUES(status),
                notes = COALESCE(VALUES(notes), notes)
        ");
        $stmtSos->execute([
            ':id'         => (string)$p['id'],
            ':ride_id'    => $p['rideId'] ?? ($p['ride_id'] ?? null),
            ':actor_role' => (string)($p['actorRole'] ?? ($p['actor_role'] ?? 'traveler')),
            ':event_type' => (string)($p['eventType'] ?? ($p['event_type'] ?? 'sos')),
            ':severity'   => (string)($p['severity'] ?? 'critical'),
            ':lat'        => isset($p['lat']) ? (float)$p['lat'] : null,
            ':lng'        => isset($p['lng']) ? (float)$p['lng'] : null,
            ':notes'      => $p['notes'] ?? ($p['resolutionNotes'] ?? null),
            ':status'     => (string)($p['status'] ?? 'open'),
        ]);
    } elseif ($eventType === 'companion_review_submitted' && !empty($p['id'])) {
        $stmtRev = $pdo->prepare("
            INSERT INTO tm_companion_reviews (id, booking_ref, target_type, rating, comment)
            VALUES (:id, :booking_ref, :target_type, :rating, :comment)
            ON DUPLICATE KEY UPDATE rating = VALUES(rating), comment = VALUES(comment)
        ");
        $stmtRev->execute([
            ':id'          => (string)$p['id'],
            ':booking_ref' => (string)($p['bookingRef'] ?? ''),
            ':target_type' => (string)($p['targetType'] ?? 'trip'),
            ':rating'      => (int)($p['rating'] ?? 5),
            ':comment'     => $p['comment'] ?? null,
        ]);
    } elseif ($eventType === 'booking_created' && !empty($p['id'])) {
        $stmtBk = $pdo->prepare("
            INSERT INTO tm_bookings (
                id, booking_reference, booking_type, customer_name, customer_email, customer_phone, amount_inr, status, payload_json
            ) VALUES (
                :id, :booking_reference, :booking_type, :customer_name, :customer_email, :customer_phone, :amount_inr, :status, :payload_json
            )
            ON DUPLICATE KEY UPDATE status = VALUES(status), payload_json = VALUES(payload_json)
        ");
        $stmtBk->execute([
            ':id'                => (string)$p['id'],
            ':booking_reference' => $p['bookingReference'] ?? ($p['booking_reference'] ?? null),
            ':booking_type'      => (string)($p['bookingType'] ?? 'tour'),
            ':customer_name'     => $p['customerName'] ?? null,
            ':customer_email'    => $p['customerEmail'] ?? null,
            ':customer_phone'    => $p['customerPhone'] ?? null,
            ':amount_inr'        => (float)($p['amountINR'] ?? 0),
            ':status'            => (string)($p['status'] ?? 'confirmed'),
            ':payload_json'      => json_encode($p, JSON_UNESCAPED_UNICODE),
        ]);
    }

    echo json_encode(['ok' => true, 'eventId' => $eventId, 'eventType' => $eventType]);
} catch (Throwable $e) {
    http_response_code(500);
    echo json_encode(['ok' => false, 'error' => 'Sync execution failed']);
}
